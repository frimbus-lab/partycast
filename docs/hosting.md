# Hosting a PartyCast server

A PartyCast server is one community: one program, one configuration file,
one data directory and one hostname. This guide starts with the quick path,
a fresh VPS and one command, then covers doing the same by hand, Docker and
Coolify, and running a server over time. Decisions behind it are in
[ADR 0026](adr/0026-the-self-hosting-toolkit.md).

- [Quick path](#quick-path)
- [What you need](#what-you-need) and [sizing](#sizing)
- [What setup does](#what-setup-does), [unattended setup](#unattended-setup)
- [Behind a reverse proxy](#behind-a-reverse-proxy)
- [Manual install](#manual-install), [Docker and Coolify](#docker-and-coolify)
- [Checking a server](#checking-a-server): `doctor` and `probe`
- [Backups](#backups), [updating](#updating), [rolling back](#rolling-back)
- [Configuration reference](#configuration-reference)

## Quick path

On a fresh Ubuntu 24.04 VPS with a public IPv4 address, after pointing an
`A` record for your hostname (such as `chat.example.com`) at it:

```sh
curl -fsSLO https://github.com/frimbus-lab/partycast/releases/latest/download/install.sh
less install.sh      # optional: it is short, and says what it does at the top
sudo sh install.sh
```

The installer downloads `partycast-server` and LiveKit, checks both against
their checksums and refuses to continue if they differ, creates a
`partycast` account and its directories, then starts the setup wizard. The
wizard asks for the hostname and the community's name, checks DNS and
whether the internet can reach the machine, then offers each change in
turn: firewall rules, a backup passphrase, the configuration file and the
systemd service. It shows every command and file before it acts and asks
first; anything you decline, it tells you how to do by hand. At the end it
prints the owner invitation as a link and a QR code: open it in the
[PartyCast app](https://github.com/frimbus-lab/partycast/releases).

If your provider has a firewall of its own (a "security group" or "cloud
firewall"), allow the same ports there; the wizard lists them.

The goal is that this takes about ten minutes from a fresh machine. It has
not yet been timed on one; please report how long it took you.

## What you need

- **A Linux machine** on x86_64 or aarch64: Ubuntu 22.04 or later, Debian 12
  or later, Fedora, or RHEL 9 and its rebuilds. Other distributions usually
  work (`sh install.sh --any-distribution`).
- **A public IPv4 address.** Members connect to the server directly, for
  voice too. A home connection behind carrier-grade NAT cannot host; the
  wizard detects that and says so. A VPS behind its provider's one-to-one NAT
  (as on AWS or GCP) works once the provider's firewall allows the ports.
- **A hostname** whose `A` record points at that address. With the server's
  own HTTPS, the record must not be proxied by a CDN (on Cloudflare: "DNS
  only").
- **These ports**, open to the internet:

  | Port        | Protocol | Purpose                                            |
  | ----------- | -------- | -------------------------------------------------- |
  | 443         | TCP      | HTTPS, the realtime connection and voice signaling |
  | 7881        | TCP      | Voice and video over TCP, when UDP is blocked      |
  | 7882        | UDP      | Voice and video                                    |
  | 3478        | UDP      | The TURN relay for restrictive networks            |
  | 30000–40000 | UDP      | TURN relay allocations                             |

  A chat-only server needs 443 alone, and behind a reverse proxy it needs
  none of its own.

### Sizing

The server is small; LiveKit forwards media without transcoding, so what
grows with use is upload bandwidth. Numbers marked **measured** were
measured as described; the rest are **estimates** from the media policy in
[`architecture.md`](architecture.md#media-policy), and need measuring on a
reference VPS (Phase 3's exit criterion).

| What                            | Figure                              | Basis                                                     |
| ------------------------------- | ----------------------------------- | --------------------------------------------------------- |
| `partycast-server` memory, idle | about 11 MB resident                | **measured**: once, below                                 |
| `livekit-server` memory, idle   | about 49 MB resident                | **measured**: once, below                                 |
| Disk: binaries                  | about 15 MB + 57 MB                 | **measured**: `partycast-server`, then `livekit-server`   |
| Disk: data                      | a few MB, plus pictures             | estimate; text messages are small, backups are compressed |
| Voice, per listener             | about 32–64 kbps down per speaker   | estimate: Opus with DTX                                   |
| One screen share, per viewer    | 8, 12 or 20 Mbps up from the server | estimate: the share presets, forwarded once per viewer    |
| A camera, per viewer            | up to about 1.5 Mbps                | estimate: 720p simulcast, the top layer                   |
| A watch link, per guest         | up to 3 Mbps up from the server     | the client's cap for the 720p, 30 fps copy guests receive |

The memory figures were measured once, on 2026-12-01: a static x86_64
release build of the server, on a new data directory, in an Ubuntu 24.04
container on a 4-core VPS, read from `VmRSS` 20 seconds after start (10.6 MB
chat only, 11.2 MB with voice), and LiveKit 1.13.11 run by it in managed
mode, 30 seconds after start (49.4 MB). Nobody was connected; memory grows
with members and calls, and that has not been measured yet.

The server's upload is what to watch: five people watching one share at
High is about 5 × 12 = 60 Mbps from the server. A 1 vCPU, 1 GB VPS is a
reasonable start for a group of friends; choose its network plan by the
streams you expect, not by CPU.

### Watch links

A member sharing a screen can invite people to watch it in a browser, with no
account and no install, by a link (ADR 0038,
[`spec/voice.md`](spec/voice.md) §8). Guests use your bandwidth, so the
feature is off until you turn it on:

```toml
[media]
voice = true
watch_links = true
# Guests who may watch one link at once: 1 to 50, 10 by default.
watch_guests = 10
```

Watch links need screen sharing, and the server refuses to start with
`watch_links` on and `screen_share` off. Every guest is one more copy of the
stream that LiveKit sends, up to 3 Mbps for the default 720p: ten guests on
one link are up to 30 Mbps of upload, on top of what the voice channel
uses. A member who chooses the share's full quality for guests sends each of
them the share's own 8, 12 or 20 Mbps instead. A member has one link at a
time; it ends when they end it or stop
sharing for a minute, after 24 hours, or when you turn the feature off.
Nothing changes in the ports above: guests reach LiveKit like members do.

**Do not log query strings for `/rtc`.** Browsers and the app connect to
LiveKit at `/rtc/v1?access_token=…`, so a proxy that logs the query of those
requests records tokens that join a call or a watch room for up to 10 minutes
(a guest's own token, 60 seconds; ADR 0038). The server itself never logs a
query. Check your proxy, and a proxy in front of an external LiveKit:

- **Caddy** writes access logs only where a site has a `log` directive. If
  yours does, delete `access_token` from `request>uri` with the `filter` log
  format's `query` filter.
- **nginx** logs `$request`, query included, in its default `combined`
  format. Turn it off for signaling with a block beside `location /`:
  `location /rtc { access_log off; … }`, repeating the `proxy_*` lines below.
- **Traefik**, Coolify's proxy, keeps no access log unless you turn one on.
  If you do, drop the path, which holds the query:
  `--accesslog.fields.names.RequestPath=drop`.
- **Cloudflare** stores request URIs, query included, only in logs you
  export with Logpush; leave `ClientRequestURI` out of such a job.

## What setup does

`sudo partycast-server setup` runs these steps in order. Each step looks
first and offers only what is missing, so running it again is safe: it
repairs what drifted and changes nothing else.

| Step          | Changes                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------ |
| `user`        | Creates the `partycast` system account, which cannot log in.                                     |
| `directories` | Creates `/var/lib/partycast` (mode 0700) and `/etc/partycast` (mode 0750).                       |
| `network`     | Nothing. Asks two public STUN servers how the internet sees the machine; explains NAT and CGNAT. |
| `dns`         | Nothing. Checks that the hostname resolves to this machine.                                      |
| `firewall`    | Adds allow rules to ufw or firewalld. Never enables ufw, never removes rules.                    |
| `backups`     | Generates `/etc/partycast/backup-passphrase`, which turns on daily backups.                      |
| `config`      | Writes `/etc/partycast/partycast.toml`, keeping a different one as `partycast.toml.previous`.    |
| `service`     | Writes the systemd unit, checks it, enables and (re)starts `partycast-server`.                   |
| `health`      | Nothing. Waits for the server, then for its certificate.                                         |
| `invite`      | Creates a single-use owner invitation and prints it with a QR code.                              |

It never installs packages, changes DNS, or touches your provider's
firewall, another service or a reverse proxy. `--dry-run` shows everything
it would do and changes nothing; `--only firewall,config` and `--skip dns`
choose steps.

The service runs as `partycast`, with no privilege beyond binding port 443,
a read-only view of the system except `/var/lib/partycast`, and a private
`/tmp`. `systemctl cat partycast-server` shows the unit.

The wizard generates a backup passphrase and shows it once. Keep it in a
password manager as well: without it no backup can be restored.

### Unattended setup

For cloud-init, Ansible or a script, give the answers in advance and
consent with `--yes`:

```sh
sudo sh install.sh --yes --answers answers.toml
# or, with the binary already installed:
sudo partycast-server setup --yes --hostname chat.example.com --server-name Friends
```

[`deploy/install/answers.example.toml`](../deploy/install/answers.example.toml)
lists every answer. Unattended output never shows the backup passphrase,
only where it is. [`deploy/cloud-init/user-data.yaml`](../deploy/cloud-init/user-data.yaml)
does all of this when a VPS is created; it writes the log, with the owner
invitation, to `/var/log/partycast-install.log`, readable by root alone.

## Behind a reverse proxy

When Caddy, nginx or Traefik already owns port 443, choose `proxy` in the
wizard (or `tls = "proxy"`). The server then listens on `127.0.0.1:8480`
without TLS, believes `X-Forwarded-For` only from loopback, and the wizard
opens only the media ports. Point the proxy at it, with WebSocket upgrades:

```text
# Caddy
chat.example.com {
    reverse_proxy 127.0.0.1:8480
}
```

```nginx
# nginx, inside the server block for chat.example.com
location / {
    proxy_pass http://127.0.0.1:8480;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

With Cloudflare's proxy in front of yours, answer `cloudflare`, which sets
`client_ip_header = "CF-Connecting-IP"` with Cloudflare's addresses as its
only senders. [`deploy/docker/README.md`](../deploy/docker/README.md#client-addresses)
explains client addresses in full ([ADR 0017](adr/0017-trusted-proxies-for-client-addresses.md)),
including locking the origin to your Cloudflare zone.

## Manual install

Everything `install.sh` and `setup` do can be done by hand:

```sh
version=X.Y.Z arch=x86_64   # or aarch64
base=https://github.com/frimbus-lab/partycast/releases/download/v${version}
curl -fLO "${base}/partycast-server-${version}-linux-${arch}"
curl -fLO "${base}/partycast-server-${version}.sha256"
sha256sum --check --ignore-missing "partycast-server-${version}.sha256"
# Optional: check that GitHub's release workflow built it.
gh attestation verify "partycast-server-${version}-linux-${arch}" --repo frimbus-lab/partycast
sudo install -m 0755 "partycast-server-${version}-linux-${arch}" /usr/local/bin/partycast-server
sudo partycast-server setup --dry-run   # shows the account, files and unit to create
partycast-server setup --hostname chat.example.com --server-name Friends --print-unit
```

`--print-unit` prints the systemd unit `setup` would install, for those who
write their own.

For voice, install `livekit-server` from
[LiveKit's releases](https://github.com/livekit/livekit/releases), the
version `install.sh` names in `LIVEKIT_VERSION`, and check it against the
SHA-256 written beside it. Then follow what `setup --dry-run` prints, or the
[configuration reference](#configuration-reference).

## Docker and Coolify

The release image is `ghcr.io/frimbus-lab/partycast-server`. Volumes,
environment variables, the image's health check and updating by tag are in
[`deploy/docker/README.md`](../deploy/docker/README.md). For Coolify,
[`deploy/coolify`](../deploy/coolify) has a service template, the container
equivalent of an unattended `setup`. In a container the orchestrator owns
TLS, the firewall and restarts, so `setup` and `rollback` do not apply there;
`doctor --offline` does.

## Checking a server

```sh
sudo partycast-server doctor
```

`doctor` checks the configuration, the data directory's permissions, the
database (`PRAGMA integrity_check` and its schema version), free disk space,
backups, the clock, the certificate (stored and served), the public address
and DNS, LiveKit and its version, the media ports, the firewall's rules, and
whether a newer release is out. Each line passes, warns or fails, with one
sentence and the fix, and it exits 1 if anything fails. It changes nothing,
prints no secrets, and is meant to be pasted into an issue. `--json` is for
scripts; `--offline` skips the checks that reach the internet (two STUN
servers, DNS, GitHub). Run as root, it reads the database as `partycast`,
so it never leaves a root-owned file in the data directory.

A machine cannot see its provider's firewall from inside, so run this on
another computer, such as your laptop:

```sh
partycast-server probe chat.example.com
```

`probe` checks the server as members reach it: DNS, HTTPS and its
certificate, the server's discovery document, 7881/tcp, and a real STUN
answer from LiveKit's TURN server on 3478/udp. 7882/udp answers only inside
a call, so it cannot be probed; if TURN answers but calls fail, check that
port.

`probe` tests the media ports at the server's own hostname. When that name
goes through a proxy or CDN, such as Cloudflare's orange cloud, which carries
HTTPS but not media, or voice uses an external LiveKit, media goes to
another name, and testing the proxy's address reports a false failure; a
failed media check says so. Name the media host, and LiveKit's ports where
they differ from its defaults:

```sh
partycast-server probe chat.example.com --media-host media.example.com --turn-tls-port 5349
```

`--media-tcp-port` and `--turn-udp-port` change the ports tested (7881 and
3478); `--turn-tls-port` adds TURN over TLS, checked with a real STUN answer
over a TLS connection whose certificate must be trusted for the media host.
Given alone, it replaces the UDP check, for a LiveKit with TURN over TLS
only. `--media-udp-port` only changes the port named in the reminder above.
`probe` cannot find the media host itself: members learn it from LiveKit
inside a call, and the server tells no one else.

`doctor` checks the media path at `livekit.node_ip` when it is set, since
that is the address LiveKit advertises, and otherwise at the public address
STUN reports. For an external LiveKit its configuration holds no media
address, so `doctor` says to run `probe --media-host` instead.

`probe` and `doctor` also work from a server built for Windows or macOS;
there `doctor` skips the checks that read Unix file modes, owners and free
space. `setup` and `rollback` configure a Linux host, so elsewhere they say
so and change nothing. Release binaries are built for Linux only.

## Backups

With a passphrase, from `setup` or `backup.passphrase_file`, the server
writes an encrypted archive of everything (the server key, the database, the
certificate, pictures) every day into `/var/lib/partycast/backups`, keeps
seven, and writes one before every database migration. `sudo -u partycast
partycast-server backup` writes one now. Copy them off the machine: they sit
on the same disk as the data.

After copying a backup off the machine, check the copy before trusting it:

```sh
PARTYCAST_BACKUP_PASSPHRASE_FILE=./passphrase partycast-server backup verify partycast-20261205T030000Z.tar.zst.age
```

`backup verify` decrypts and reads the whole archive, checks every file
against the sizes and SHA-256 digests in its manifest, restores it into a
new temporary directory readable only by you, opens the restored database
read-only, runs SQLite's integrity check and checks the server key against
the fingerprint. It prints when the backup was taken, by which version, its
schema version, how many members, channels and messages it holds and its
size, and whether this build can restore it: the same schema version or an
older one, which `import` migrates, can be; a newer one needs the release
it names. A wrong passphrase, an incomplete copy, a damaged archive, a file
that does not match the manifest and a newer schema each say so; it exits
1 unless everything passed, and `--json` is for scripts. It never touches a
data directory and needs no configuration, so it runs on any computer: the
passphrase comes as for `import`, from `backup.passphrase_file`,
`PARTYCAST_BACKUP_PASSPHRASE`, `PARTYCAST_BACKUP_PASSPHRASE_FILE` or a
prompt. The temporary directory, which holds the server's keys in clear for
a moment, is removed when it finishes, fails or is stopped with Ctrl+C; set
`TMPDIR` to put it on a disk with room for the restored data. Restoring, moving to a new machine, and the
archive format are in [`deploy/docker/README.md`](../deploy/docker/README.md#backups);
on a host, run the same `import` command as `partycast` with the service
stopped.

## Updating

The server checks GitHub Releases daily and logs new versions; admins see
them in the app. To update a host install:

```sh
sudo partycast-server self-update     # checks the checksum, keeps the old binary as .previous
sudo systemctl restart partycast-server
```

or run the newest `install.sh` again, which also updates LiveKit to the
version that release is tested with. Read the release notes first: they say
when a release migrates the database, which the server backs up first.

### Version notes

- **From 0.2.x:** the server can serve HTTPS itself (`[tls]`), reads
  `backup.passphrase_file`, and reads `/etc/partycast/partycast.toml` when
  no configuration is named. 0.2.x refuses a configuration with those keys,
  so remove them before rolling back to it; `rollback` checks this first.
- **From 0.1.x:** new members wait for approval in a `welcome` channel the
  upgrade adds at the top ([ADR 0024](adr/0024-new-members-wait-in-the-welcome-channel.md)).
  Invitation links created before the upgrade keep their role, so they still
  let people in as full members without approval. To have newcomers
  approved, revoke those links in **Server settings → Invitations** and
  create new ones with **Needs approval** on.

## Rolling back

```sh
sudo systemctl stop partycast-server
sudo partycast-server rollback
sudo systemctl start partycast-server
```

`rollback` puts back the release that `self-update` or `install.sh` kept as
`partycast-server.previous`. If the newer release migrated the database
after it was installed, it restores the backup that release took just
before migrating, with the older release's own `import`; everything written
since is lost, and it says so before asking. It first checks that the older
release accepts the configuration file, and changes nothing if it does not
(a release older than a configuration key you use refuses that key). The
newer binary is kept as `partycast-server.rolled-back`. In a container, roll
back by deploying the older image tag and importing the backup
([`deploy/docker/README.md`](../deploy/docker/README.md#rolling-back)).

## Configuration reference

The server reads one TOML file: `--config`, `PARTYCAST_CONFIG`, or
`/etc/partycast/partycast.toml` when neither is given. `PARTYCAST_*`
variables override it (`__` separates sections, as in
`PARTYCAST_BACKUP__KEEP`). A variable's text is read as `true` or `false`, a
number, a list such as `[invite, request]`, or else as text. Put text that
would read as something else in double quotes: `PARTYCAST_SERVER_NAME="123"`,
with the quotes inside the value. Unknown keys are errors.

| Key                                                               | Meaning                                                                                                                                         |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `origin`                                                          | **Required.** The address members use, `https://chat.example.com`. Changing it voids every invitation.                                          |
| `server_name`                                                     | **Required.** The community's name.                                                                                                             |
| `data_dir`                                                        | **Required.** The data directory ([`spec/data.md`](spec/data.md)).                                                                              |
| `listen`                                                          | Plain HTTP, `127.0.0.1:8480` by default. Never expose it directly.                                                                              |
| `[tls]`                                                           | The server's own HTTPS with a Let's Encrypt certificate. Absent: plain HTTP for a reverse proxy.                                                |
| `tls.listen`                                                      | `[::]:443` by default.                                                                                                                          |
| `tls.acme_email`                                                  | Optional contact for the CA.                                                                                                                    |
| `tls.acme_directory`                                              | Let's Encrypt's production directory by default; its staging directory for tests.                                                               |
| `tls.acme_ca_file`                                                | A PEM CA to trust for a private ACME directory.                                                                                                 |
| `backup.passphrase_file`                                          | A file holding the backup passphrase. `PARTYCAST_BACKUP_PASSPHRASE(_FILE)` take precedence.                                                     |
| `backup.interval`, `keep`, `dir`                                  | `24h`, `7` and `<data_dir>/backups` by default.                                                                                                 |
| `[media]`, `[livekit]`                                            | Voice, cameras, screen sharing and watch links, and the LiveKit for them ([`deploy/docker/README.md#media`](../deploy/docker/README.md#media)). |
| `client_ip_header`, `trusted_proxies`, `client_ip_header_sources` | Client addresses behind a proxy ([ADR 0017](adr/0017-trusted-proxies-for-client-addresses.md)).                                                 |
| `download_url`                                                    | Where the invitation page's download buttons lead.                                                                                              |
| `update_check`                                                    | `true`: check GitHub Releases daily.                                                                                                            |

With `[tls]`, the certificate and the ACME account are kept in
`<data_dir>/keys/`, so backups carry them and a server restored on a new
machine with the same hostname keeps its certificate.

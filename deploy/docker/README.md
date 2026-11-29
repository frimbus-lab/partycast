# Container image

The server ships as a container image,
`ghcr.io/frimbus-lab/partycast-server`, and as static binaries for Linux on
x86_64 and aarch64, both from
[GitHub Releases](https://github.com/frimbus-lab/partycast/releases). The
image is distroless: CA certificates, no shell, running as UID 65532. Out of
the box it serves chat only and needs no LiveKit; voice, cameras and screen
sharing need an external LiveKit (below). Pin a version:

```sh
docker pull ghcr.io/frimbus-lab/partycast-server:X.Y.Z
```

Each release tags its image `X.Y.Z`, `X.Y` and `latest`. Pin `X.Y.Z` and
change it deliberately (see [Updating](#updating)); `latest` changes under
you on the next pull.

The image carries PartyCast's `LICENSE` and `NOTICE`, and the license texts
of the crates the server links in `THIRD_PARTY_NOTICES.txt`, in
`/usr/share/doc/partycast-server`.

`Dockerfile` builds the same server from source, on a glibc base, from the
repository root:

```sh
docker build -f deploy/docker/Dockerfile -t partycast-server .
```

That image carries `LICENSE` and `NOTICE`; `mise run notices:server <file>`
writes the third-party notices. `mise run test:image` builds it and checks it;
`PARTYCAST_IMAGE=<image> mise run test:image` checks another, such as a
release's. [`compose.yaml`](compose.yaml) is a minimal example.

## Configuration

The server reads `PARTYCAST_*` variables, or a TOML file mounted read-only
and named by `PARTYCAST_CONFIG`. Unknown keys are errors. Variables override
the file, so the image's `PARTYCAST_LISTEN` and `PARTYCAST_DATA_DIR` win over
`listen` and `data_dir` in a mounted file. To change either one, set the
variable.

| Variable                             | Value                                                                                                     |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `PARTYCAST_ORIGIN`                   | **Required.** The public address, such as `https://chat.example.com`. Changing it voids every invitation. |
| `PARTYCAST_SERVER_NAME`              | **Required.** The community name shown to people joining.                                                 |
| `PARTYCAST_LISTEN`                   | `0.0.0.0:8480`, set by the image. The container port to publish or proxy to.                              |
| `PARTYCAST_DATA_DIR`                 | `/data`, set by the image.                                                                                |
| `PARTYCAST_ACCESS`                   | Defaults to invitations only. Leave it unset for now.                                                     |
| `PARTYCAST_CLIENT_IP_HEADER`         | The header your proxy puts the client's address in. See the next section.                                 |
| `PARTYCAST_TRUSTED_PROXIES`          | The proxies allowed to report it. Defaults to `private`. See the next section.                            |
| `PARTYCAST_CLIENT_IP_HEADER_SOURCES` | Who may send a CDN's header, such as `cloudflare`. See the next section.                                  |
| `PARTYCAST_DOWNLOAD_URL`             | Optional `https://` target for the landing page's download buttons. Defaults to GitHub Releases.          |
| `PARTYCAST_BACKUP_*`                 | Scheduled backups. See [Backups](#backups).                                                               |
| `PARTYCAST_UPDATE_CHECK`             | `true`: check GitHub Releases for new versions at start and daily. See [Updating](#updating).             |
| `RUST_LOG`                           | Log filter, `info` by default. Logs go to stderr.                                                         |

## Behind a reverse proxy

Terminate TLS at the proxy and forward HTTP, including WebSocket upgrades,
to port 8480. Do not publish 8480 on a public interface. In Coolify, expose
port 8480 and add no port mapping; Coolify's proxy reaches the container on
its Docker network.

### Client addresses

Rate limits count requests per client address. Behind a proxy every
connection comes from the proxy, so all members would share one budget
unless the proxy tells the server who the client is. Three settings
control that, as variables or as keys in the TOML file
([ADR 0017](../../docs/adr/0017-trusted-proxies-for-client-addresses.md)):

| Variable                             | Key                        | Value                                                                                      |
| ------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------ |
| `PARTYCAST_CLIENT_IP_HEADER`         | `client_ip_header`         | `X-Forwarded-For`, or a CDN's header such as `CF-Connecting-IP`. Unset: no header is read. |
| `PARTYCAST_TRUSTED_PROXIES`          | `trusted_proxies`          | Addresses whose headers are believed. Defaults to `private`.                               |
| `PARTYCAST_CLIENT_IP_HEADER_SOURCES` | `client_ip_header_sources` | Addresses allowed to send a header other than `X-Forwarded-For`. Required for one.         |

The last two take a comma-separated list (a TOML array in the file) of
CIDR ranges such as `172.18.0.0/16`, single addresses, and these presets.
An empty list is an error, so an empty variable stops the server rather
than silently changing who is trusted.

- `loopback`: `127.0.0.0/8` and `::1`.
- `private`: loopback, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` and
  `fc00::/7`.
- `cloudflare`: [Cloudflare's published ranges](https://www.cloudflare.com/ips/),
  IPv4 and IPv6, as of the release you run (`apps/server/src/client_ip/ranges.rs`
  dates them). Cloudflare changes them rarely and announces changes in
  advance. If it adds a range before a release does, list it next to the
  preset, as in `cloudflare, 198.51.100.0/24`.

The server reads headers only when the connection comes from a trusted
proxy; from anywhere else the connection's address is the client. It then
walks `X-Forwarded-For` from the right, past every trusted proxy, to the
first address that is not one: the address that handed the request to your
proxies. That address is the client, unless it is in
`client_ip_header_sources`; only then is the configured header, such as
`CF-Connecting-IP`, believed. Your proxy must append the address it sees to
`X-Forwarded-For`, as Traefik, Caddy and nginx (with
`$proxy_add_x_forwarded_for`) do.

Your proxy must also drop `X-Forwarded-For` from everyone but your CDN, if
you have one. Traefik does so by default; do not set its `forwardedHeaders.insecure`, and
list only your CDN's ranges, never private ones, in
`forwardedHeaders.trustedIPs`. Otherwise a client that reaches the proxy
through Docker's gateway, which `private` contains, can write a Cloudflare
address into the chain, and the server would walk past the gateway to it.

The default, `private`, fits a proxy on the same host or the same Docker
network, which reaches the container from a private address. Anything else
on those networks counts as a proxy too, so narrow it, for example to the
subnet of the Docker network the proxy shares with the container, when
other tenants share it. Never publish port 8480 on a public interface.
Docker's userland proxy can make outside clients appear to come from the
bridge's gateway, a private address.

**Behind a proxy alone**, set `PARTYCAST_CLIENT_IP_HEADER=X-Forwarded-For`.
A client can write anything into the header, but the walk stops at the
address your proxy appended, so it cannot name another address.

**Behind Cloudflare and a proxy**, `X-Forwarded-For` would name Cloudflare's
edge, so everyone who reaches the same edge would share one limit. Set:

```sh
PARTYCAST_CLIENT_IP_HEADER=CF-Connecting-IP
PARTYCAST_CLIENT_IP_HEADER_SOURCES=cloudflare
```

`CF-Connecting-IP` is then believed only when the address your proxy saw is
one of Cloudflare's. A client that bypasses Cloudflare and connects to your
proxy directly is limited by its own address, whatever it writes in the
header. If Docker's userland proxy relays connections to your proxy, as it
does over IPv6 when the Docker network has no IPv6, your proxy sees the
bridge's gateway rather than Cloudflare, and those requests share one limit.

Cloudflare's addresses prove only that a request crossed Cloudflare, not
that it came through your zone. A Cloudflare Worker on anyone's account
that fetches your origin directly sends a real edge address and a
`CF-Connecting-IP` of its choosing, and in a Worker on your own zone the
header comes from `X-Real-IP`, which the script can set
([Cloudflare's header reference](https://developers.cloudflare.com/fundamentals/reference/http-headers/)).
To close that, lock the origin to your own zone:
[Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/)
with a certificate for your zone (the shared Cloudflare certificate admits
every zone), a
[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/),
or a firewall. ufw does not filter ports that Docker publishes, so a
firewall allowlist must live in the `DOCKER-USER` iptables chain, admitting
only [Cloudflare's addresses](https://www.cloudflare.com/ips/) on 80 and
443; it stops direct clients but not other zones. A Tunnel's `cloudflared`
reaches your proxy from inside your network, so check which address your
proxy then appends to `X-Forwarded-For`.

**In Coolify** behind Cloudflare (proxied records), add those two variables
to the resource. Coolify's Traefik reaches the container from its address on
the Docker network, inside `private`, and appends Cloudflare's address to
`X-Forwarded-For`, so `PARTYCAST_TRUSTED_PROXIES` can stay unset. To narrow
it, set it to the subnet of that network, which
`docker network inspect coolify --format '{{range .IPAM.Config}}{{.Subnet}} {{end}}'`
prints.

### Upgrading

Earlier versions believed any header from a private address. A server
whose `PARTYCAST_CLIENT_IP_HEADER` names a header other than
`X-Forwarded-For`, such as `CF-Connecting-IP` or `X-Real-IP`, now refuses
to start until `PARTYCAST_CLIENT_IP_HEADER_SOURCES` is set, so add it
**before** deploying the new version. `X-Forwarded-For` now means the
address your proxies received the request from, which is what its last
entry was before whenever only one proxy sat in front.

## Data volume

Mount a named volume, or Coolify persistent storage, at `/data`. Without
one, Docker creates an anonymous volume. That volume is lost when the
container is recreated, as on every upgrade, and the server key goes with
it. Members then see a different server, and every invitation and joined
device breaks.

`/data` holds the server key (`keys/`), the SQLite database, eventually
attachments, and by default the backups (`backups/`); `docs/spec/data.md`
describes the layout. All of it is owner-only, for UID 65532: the image
creates `/data` with mode `0700`, and the server creates its files with mode
`0600`. A new named volume inherits that. A bind mount must belong to that
user, for example `install -d -m 0700 -o 65532 -g 65532 ./data`.

The image also works with `--read-only --tmpfs /tmp --cap-drop ALL
--security-opt no-new-privileges`.

## First owner invitation

Run commands inside the container, as its default user, so new files stay
owned by UID 65532:

```sh
docker exec <container> partycast-server invite create --role owner
```

This prints a single-use link valid for 7 days (`--expires`, `--uses`).
Open it in the PartyCast app. `partycast-server fingerprint` prints the
server's fingerprint.

## Health

The image's `HEALTHCHECK` runs `partycast-server healthcheck`, which asks
the server's `/healthz` over loopback and fails after 2 seconds. During
the first 10 seconds it checks every 2 seconds, then every 30 seconds. In
Coolify, turn the dashboard health check off. Coolify runs that check with
curl or wget, which the image lacks, and with it off Coolify waits on the
image's `HEALTHCHECK` instead. From outside the container, probe
`GET /healthz`, which returns `200 ok`.

## Backups

A PartyCast archive is one encrypted file holding the whole server: the
server key, a consistent snapshot of the database and, later, attachments.
Scheduled backups, `backup`, `export` and `import` all use it, so every
backup is also a tested way to move the server. The format is
[`docs/spec/data.md`](../../docs/spec/data.md) §3.

Archives are encrypted with a passphrase (age with scrypt), because they
hold the server's private key and every message. Keep the passphrase in a
password manager as well as on the server: without it, no backup can be
restored.

### Scheduled backups

Once it has a passphrase, the server writes a backup every day and keeps
the last seven. Without one, it logs a warning at start and writes none.

| Variable                           | Value                                                                |
| ---------------------------------- | -------------------------------------------------------------------- |
| `PARTYCAST_BACKUP_PASSPHRASE_FILE` | A file holding the passphrase, such as a mounted secret. Preferred.  |
| `PARTYCAST_BACKUP_PASSPHRASE`      | The passphrase itself, where a file cannot be mounted. Set only one. |
| `PARTYCAST_BACKUP__INTERVAL`       | `24h` by default. Also `30m`, `12h`, `7d` and so on, or `off`.       |
| `PARTYCAST_BACKUP__KEEP`           | How many backups to keep, `7` by default. Older ones are deleted.    |
| `PARTYCAST_BACKUP__DIR`            | Where backups go, `/data/backups` by default.                        |

Each backup is `partycast-<UTC time>.tar.zst.age`, written under a
temporary name and renamed when complete, and readable only by UID 65532.
A failed backup is logged and tried again at the next interval; it never
stops the server. The first backup after a start comes one interval after
the newest existing one, so frequent redeploys do not skip backups.

`/data/backups` shares a volume, and a disk, with the data. It undoes
mistakes, but not the loss of that volume or disk. Mount a second volume at
`/backups`, ideally on another disk, set `PARTYCAST_BACKUP__DIR=/backups`,
and copy backups off the host regularly. The image creates `/backups`
owner-only for UID 65532, and a new named volume inherits that. A bind mount
must belong to that user.

### In Coolify

1. In the resource's **Persistent Storage**, add a volume mount with the
   destination path `/backups`.
2. In **Environment Variables**, add `PARTYCAST_BACKUP__DIR` = `/backups`
   and `PARTYCAST_BACKUP_PASSPHRASE` = the passphrase. Make it a runtime
   variable, not a build variable, and mark it literal if it contains `$`.
   Optionally add `PARTYCAST_BACKUP__INTERVAL` and `PARTYCAST_BACKUP__KEEP`.
3. Redeploy. The log shows `scheduled backups are on`, and the first backup
   follows.

Coolify keeps the variable encrypted, but anyone with Docker access on the
host can read it with `docker inspect`. A file mount at a path such as
`/run/secrets/partycast-backup` with `PARTYCAST_BACKUP_PASSPHRASE_FILE`
pointing at it works too, if the file is readable by UID 65532.

### Back up now

```sh
docker exec <container> partycast-server backup
```

It writes into the backup directory, applies `keep` and prints the file's
path. It uses the container's passphrase variable; without one, add `-it`
to type the passphrase.

### Export

`export` writes an archive while the server keeps running. Write it to
standard output to get it out of the container. It then needs the
passphrase in a variable; `-e NAME` without a value passes your shell's
value without putting it on the command line:

```sh
read -rs PARTYCAST_BACKUP_PASSPHRASE && export PARTYCAST_BACKUP_PASSPHRASE
(umask 077 && docker exec -e PARTYCAST_BACKUP_PASSPHRASE <container> \
  partycast-server export - > partycast.tar.zst.age)
```

`umask 077` keeps the file readable by you alone. `export <file>` inside the
container works too, for example into `/backups`. Commands print the
server's fingerprint and what the archive holds.

### Import

`import` refuses to run while a server uses the volume, so stop the
container and run the import in a one-off container on the same volume. It
checks every file against the archive's manifest before it changes
anything, migrates a database from an older version, and refuses one from a
newer version (upgrade the image first).

```sh
docker stop <container>
docker run --rm -i -v <volume>:/data -e PARTYCAST_BACKUP_PASSPHRASE \
  partycast-server import - --replace < partycast.tar.zst.age
docker start <container>
```

`--replace` overwrites the server data already in the volume. Leave it out
for a new, empty volume. To restore a scheduled backup, mount the backup
volume and type the passphrase:

```sh
docker run --rm -it -v <volume>:/data -v <backup-volume>:/backups \
  partycast-server import /backups/partycast-20261126T030000Z.tar.zst.age --replace
```

In Coolify, stop the resource, run the command on the host with the volume
names from **Persistent Storage** (or `docker volume ls`), then start it.

If an import is interrupted while it replaces data, the previous data may
remain in `/data/.partycast-replaced`. Import refuses to run until that
directory is moved out of the volume, so it is never deleted unseen.

### Moving to another host

Export on the old host, copy the file, create the volume and import it on
the new host, start the server, then point DNS at it. The server keeps its
key, so its fingerprint and every member's derived key stay the same, and
members reconnect without noticing. Check that `partycast-server
fingerprint` prints the same value on both hosts.

## Updating

### Knowing when to update

The server checks GitHub Releases for a newer stable version at start and
then once a day. When it finds one it logs, once per version:

```text
WARN partycast-server X.Y.Z is available current=... notes=https://github.com/... guide=...
```

Admins and owners also see it in the app, under **Server settings**, next to
the version the server runs. The check is a single anonymous request to
`api.github.com` with the `User-Agent` `partycast-server/<version>`; it sends
nothing about your server or its members. A failed check is logged and
retried the next day, and never affects the server. Set
`PARTYCAST_UPDATE_CHECK=false` (or `update_check = false` in the file) to turn
it off, for example on a host without internet access. The check connects
to `api.github.com` directly, over TLS 1.2 or 1.3, and does not use
`HTTPS_PROXY`; on a host that reaches the internet only through a proxy,
turn it off and watch the releases page instead.

To check by hand:

```sh
docker exec <container> partycast-server update-check
partycast-server --version
```

`update-check` prints the running and newest versions and exits 1 if GitHub
cannot be reached. Read the release notes before updating: they say when a
release changes the database or needs a configuration change.

### Before you update

With a backup passphrase configured, the server backs itself up before it
migrates the database, as
`partycast-<UTC time>-pre-migration-<from>-to-<to>.tar.zst.age` in the
backup directory. It keeps the newest three of these, apart from scheduled
backups. If that backup fails, the server stops without migrating: fix the
cause, such as a full disk, or go back to the previous version. A release
that does not change the database writes no such backup.

Without a passphrase, the server logs a warning and migrates anyway, and
you cannot roll back. Set one first (see [Backups](#backups)), or run
`partycast-server backup` yourself.

Only `serve` migrates. Until the new server has started once, other
commands of the new version, such as `invite create`, refuse the database
and say to start the server first.

A server that must migrate needs the data directory to itself: if the old
server still runs on it, the new one exits at once with `stop the other
server, then start this one`, and changes nothing. Stopping the old
container before starting the new one, as `docker compose up -d` does,
avoids that; orchestrators that start the new container first need the
step below for Coolify, or its equivalent.

### Docker Compose

Pin the version in `compose.yaml`:

```yaml
services:
  partycast:
    image: ghcr.io/frimbus-lab/partycast-server:X.Y.Z
```

Then change the tag to the new version and run:

```sh
docker compose pull
docker compose up -d
docker compose logs -f partycast
```

The container is replaced and keeps its volume, so the server keeps its key,
its data and its members. The log shows the new version in the
`partycast-server is ready` line.

### Coolify

Run the resource from the published image rather than from the repository,
so that you choose when to update:

1. Create the resource as a **Docker Image** with
   `ghcr.io/frimbus-lab/partycast-server` and the tag `X.Y.Z`, or change an
   existing resource to it. Keep its persistent storage at `/data` (and
   `/backups`) and its environment variables.
2. To update, change the tag to the new version and **Redeploy**. Coolify
   pulls the image and replaces the container on the same volumes.
3. Check the deployment log for `partycast-server is ready` with the new
   version.

Coolify updates a Docker Image resource with no host port published as a
rolling update: it starts the new container, waits for its health check,
and only then stops the old one. That is fine for most releases, but a
release whose notes say it **migrates the database** cannot start next to
the old server. Coolify then keeps the old container and reports the
deployment failed; nothing is lost. For such a release:

1. Change the tag to the new version.
2. **Stop** the resource, and wait until it shows as stopped.
3. **Deploy**. With no old container running, the new one backs up,
   migrates and starts.

To have every update stop the old container first instead, choose the
container naming option **Consistent name (no rolling updates)** in the
resource's settings; updates then have a short downtime. Coolify's
[rolling updates](https://coolify.io/docs/applications/deployments/rolling-updates)
page lists when it rolls.

A resource built from the repository's `main` branch updates on every
deploy instead, with whatever `main` holds; use a release tag for a
community others depend on.

### systemd with the static binary

Each release has `partycast-server-X.Y.Z-linux-x86_64` and
`partycast-server-X.Y.Z-linux-aarch64`, fully static, with their SHA-256
sums in `partycast-server-X.Y.Z.sha256`. A minimal unit:

```ini
# /etc/systemd/system/partycast-server.service
[Unit]
Description=PartyCast server
After=network-online.target
Wants=network-online.target

[Service]
User=partycast
EnvironmentFile=/etc/partycast/partycast.env
ExecStart=/usr/local/bin/partycast-server serve
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/partycast

[Install]
WantedBy=multi-user.target
```

with `PARTYCAST_DATA_DIR=/var/lib/partycast`, `PARTYCAST_ORIGIN`,
`PARTYCAST_SERVER_NAME` and the rest in `partycast.env` (mode `0600`). To
install or update:

```sh
version=X.Y.Z arch=x86_64   # or aarch64
base=https://github.com/frimbus-lab/partycast/releases/download/v${version}
curl -fLO "${base}/partycast-server-${version}-linux-${arch}"
curl -fLO "${base}/partycast-server-${version}.sha256"
sha256sum --check --ignore-missing "partycast-server-${version}.sha256"
# Optional: check that GitHub's release workflow built it.
gh attestation verify "partycast-server-${version}-linux-${arch}" --repo frimbus-lab/partycast
sudo install -m 0755 "partycast-server-${version}-linux-${arch}" /usr/local/bin/partycast-server
sudo systemctl restart partycast-server
journalctl -u partycast-server -f
```

`install` replaces the file atomically; the running server keeps the old one
until it restarts. Or let the binary do the same steps itself:

```sh
sudo partycast-server self-update
sudo systemctl restart partycast-server
```

`self-update` downloads the newest release for this architecture, checks it
against the release's checksums, runs it once to check that it reports the
new version, keeps the current executable as
`/usr/local/bin/partycast-server.previous`, replaces it and asks you to
restart. It prints the `gh attestation verify` command for the new binary.
The new binary keeps the old one's mode and owner. Run again before the
restart, it changes nothing and says to restart first, so `.previous` stays
the version the server runs.
It works only for the static release binaries, and refuses to run in a
container.

### Version notes

- **From 0.1.x:** new members wait for approval in a `welcome` channel the
  upgrade adds at the top ([ADR 0024](../../docs/adr/0024-new-members-wait-in-the-welcome-channel.md)).
  Invitation links created before the upgrade keep their role, so they still
  let people in as full members without approval. To have newcomers
  approved, revoke those links in **Server settings → Invitations** and
  create new ones with **Needs approval** on.

### Rolling back

An older server refuses a database a newer one has migrated, so going back
means restoring the backup taken before the migration, with the older
version. The backup is in the backup directory: `/data/backups` by default,
or wherever `PARTYCAST_BACKUP__DIR` points, such as `/backups`. With Docker,
stop the container, then run the old version's `import` with the same
environment. With backups in `/data/backups`:

```sh
docker stop <container>
docker run --rm -it -v <volume>:/data -e PARTYCAST_BACKUP_PASSPHRASE \
  ghcr.io/frimbus-lab/partycast-server:<old version> \
  import /data/backups/partycast-<time>-pre-migration-<from>-to-<to>.tar.zst.age --replace
```

With `PARTYCAST_BACKUP__DIR=/backups` on a second volume, also mount it,
with `-v <backup-volume>:/backups`, and import
`/backups/partycast-<time>-pre-migration-<from>-to-<to>.tar.zst.age`.
`import` asks for the passphrase if it is not in the environment.

Then start the container again on the old tag. With systemd, stop the
service, put the old binary back (`self-update` kept it as
`partycast-server.previous`), run `partycast-server import <backup>
--replace` as the service's user with its environment, and start it.
Everything written since the update is lost; a release that did not change
the database needs no import, only the old version.

### Why the server does not replace itself

In a container, the image is the server: the orchestrator recreates the
container from it on every restart, update or move, so a binary that
replaced itself inside would be undone and would no longer match what you
deployed. Updating by tag keeps the version you run written down, makes
rollbacks a tag change, and lets you choose when the update and its
migration happen. On a host, `self-update` exists but still waits for you
to restart. [ADR 0015](../../docs/adr/0015-server-updates.md) records the
decision.

## Media

The server offers only the media features its host turns on
([`docs/spec/voice.md`](../../docs/spec/voice.md) §6), and clients hide the
rest:

| Variable                        | Default       | Turns on                             |
| ------------------------------- | ------------- | ------------------------------------ |
| `PARTYCAST_MEDIA__VOICE`        | `false`       | Voice channels and microphones       |
| `PARTYCAST_MEDIA__CAMERA`       | same as voice | Cameras in voice channels            |
| `PARTYCAST_MEDIA__SCREEN_SHARE` | same as voice | Screen sharing, with audio, in voice |

With voice off the server is chat only: it starts no LiveKit, reads no
`PARTYCAST_LIVEKIT__*` variable and serves no `/rtc` signaling. Cameras and
screen sharing need voice; turning either on without it stops the server
with an error. Voice channels created while voice was on stay, and refuse
joins until it is on again.

Voice needs LiveKit. This image has no `livekit-server`, so managed mode is
unavailable. Point the server at a separate LiveKit instead:

```sh
PARTYCAST_MEDIA__VOICE=true
PARTYCAST_LIVEKIT__MODE=external
PARTYCAST_LIVEKIT__URL=http://livekit:7880
PARTYCAST_LIVEKIT__API_KEY=<key>
PARTYCAST_LIVEKIT__API_SECRET=<secret>
```

API and webhook secrets must be at least 32 bytes; the server refuses
to start with a shorter or empty one. LiveKit must post webhooks to
`http://<this server>/livekit/webhook`,
signed with a key the server knows (`docs/spec/voice.md` §4). By default
that is the server's own key: set LiveKit's `webhook.api_key` to it.

Several PartyCast servers may share one LiveKit. Give each its own API key
in LiveKit's `keys`, add one more key that only signs webhooks, list every
server's webhook URL, and give each server that webhook key:

```sh
PARTYCAST_LIVEKIT__WEBHOOK_API_KEY=<webhook key>
PARTYCAST_LIVEKIT__WEBHOOK_API_SECRET=<webhook secret>
```

Rooms are named after each server's fingerprint, so they never collide,
and each server ignores events about other servers' rooms. LiveKit does not
isolate keys from each other, though: every key can reach every room, so
share a LiveKit only between servers whose hosts trust each other.

Clients reach LiveKit signaling through this server, so the HTTP side
still needs only one hostname. LiveKit's own media ports must be reachable
directly (see [`docs/architecture.md`](../../docs/architecture.md#networking)).

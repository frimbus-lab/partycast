# 26. The self-hosting toolkit: installer, setup, doctor and rollback

- **Status:** Proposed
- **Date:** 2026-12-01

## Context

Roadmap Principle 2 says one guided command takes a fresh VPS to a working
server and a printed owner invitation in about ten minutes. Until now hosting
meant Docker or a hand-written systemd unit, and a long guide. Phase 4 asks
for an install script, a `setup` wizard (DNS, CGNAT detection, firewall, TLS,
systemd, a QR code), `doctor`, and `update` and `rollback`.

The architecture promised "TLS (ACME) or behind a reverse proxy", but the
server had no TLS listener: `listen` said "built-in TLS listener (later
phase)". On a fresh VPS nothing else terminates TLS, so the guided path needs
one, or a second program to install and configure.

Hosts run these tools as root, on machines they care about. Each one needs a
clear limit on what it trusts and what it may change.

## Decision

### The installer's trust model

- `deploy/install/install.sh` is published with every release, as
  `releases/latest/download/install.sh`, and listed in `SHA256SUMS.txt`. The
  guide tells hosts to download it to a file and run it with `sudo sh`, so
  that it can be read first; it is never piped from the network into a shell
  by anything the project documents.
- It downloads `partycast-server-<version>-linux-<arch>` and
  `partycast-server-<version>.sha256` from the same release over HTTPS, and
  refuses to install unless the digests match and the binary reports that
  version. That is the trust `self-update` already has (ADR 0015): integrity
  against the release, over TLS to GitHub. Provenance stays optional, with
  `gh attestation verify`, which the installer prints when `gh` is present.
- LiveKit is verified against SHA-256 digests written into `install.sh`
  itself, for the version `mise.toml` pins. The trust anchor for LiveKit is
  therefore PartyCast's reviewed repository, not whatever LiveKit's release
  page serves on the day.
- Nothing downloaded is passed to a shell. Downloads go to a temporary
  directory that is removed on exit. Re-running the script upgrades or
  repairs an installation; a replaced `partycast-server` is kept as
  `partycast-server.previous`, as `self-update` keeps it.
- Supported distributions are Ubuntu 22.04 and later, Debian 12 and later,
  Fedora, and RHEL 9 with its rebuilds, on x86_64 and aarch64. The binary is
  static, so `--any-distribution` lets a host try others.

### How LiveKit is installed

- The unmodified upstream `livekit-server` release (ADR 0006), the pinned
  version, in `/usr/local/bin`, run in managed mode as a child of
  `partycast-server`, which writes its configuration (ADR 0012). It is not a
  second service, and it has no configuration file on disk.
- It changes only when `install.sh` from a newer release runs.
  `self-update` replaces `partycast-server` alone; `doctor` warns when the
  installed LiveKit is not the version this release was tested with.

### The server's own TLS

- A new `[tls]` section turns on an HTTPS listener, on `[::]:443` by
  default, with a certificate from an ACME CA, Let's Encrypt by default. The
  certificate is for the origin's hostname, which must then be an `https://`
  domain name.
- The challenge is TLS-ALPN-01, answered on the listener itself, so a host
  opens 443/tcp and nothing else for HTTPS; port 80 stays free. The
  certificate is renewed when a third of its lifetime remains; a failure is
  retried with backoff, from two minutes up to six hours, and never stops the
  server.
- The ACME account and the certificate live in `keys/`
  (`acme-account.json`, `tls-certificate.pem`, `tls-key.pem`), owner-only.
  Backups and exports therefore carry them, so a server moved to a new
  machine on the same hostname keeps its certificate and does not spend the
  CA's rate limits.
- The plain listener on `listen` keeps running, on loopback, for
  `healthcheck` and for a managed LiveKit's webhooks.
- The client is `instant-acme` over the server's own hyper and rustls with
  ring, with `rcgen` for the challenge certificate and the request; no
  second TLS stack. Reverse-proxy mode stays as it is (ADR 0017).

### What `setup` may change

`partycast-server setup` runs on the host, as root, in steps. Each step
looks first, offers only what is missing, states every command and every file
(with its contents, except secrets) before acting, and asks. Declined or
failed steps print the commands to run by hand. `--dry-run` only shows;
`--yes` with `--answers` or flags runs unattended, as cloud-init does. The
complete list of what it may change:

- create the `partycast` system account;
- create `/var/lib/partycast` (mode 0700, the account's) and `/etc/partycast`
  (mode 0750, root and the account's group);
- add allow rules for the server's ports to ufw or firewalld. It never
  enables ufw, which without an SSH rule would lock the host out, and never
  removes or changes other rules;
- write `/etc/partycast/backup-passphrase` (generated, mode 0640), shown once
  on a terminal and never in unattended output;
- write `/etc/partycast/partycast.toml` (mode 0640), keeping a different one
  as `partycast.toml.previous`, and warning when the origin changes;
- write `/etc/systemd/system/partycast-server.service`, check it with
  `systemd-analyze verify`, reload systemd, enable and restart the service;
- create a single-use owner invitation, as the service account, and print it
  as a link and a QR code.

It installs no packages, and never touches DNS, a provider's firewall,
another service or a reverse proxy; for those it says what to do. Checks
that change nothing (the public address, CGNAT, DNS, health, the
certificate) never stop it: they explain and continue, because the server
retries its certificate once the host fixes DNS.

The unit runs the server as `partycast` with only `CAP_NET_BIND_SERVICE`
(none behind a proxy), `NoNewPrivileges`, `ProtectSystem=strict` with the
data directory alone writable, private `/tmp` and devices, and the
`@system-service` system-call set.

The configuration gains `backup.passphrase_file`, a path, so that every
command reads the passphrase from the configuration alone; the environment
variables still take precedence. Commands read `/etc/partycast/partycast.toml`
when neither `--config` nor `PARTYCAST_CONFIG` names a file.

### Network facts behind traits

The public address comes from two public STUN servers (Cloudflare's and
Google's, as LiveKit's `use_external_ip` uses), asked from one socket. The
verdict compares that with the machine's own address: the same address is
public; a private address with ports kept is a cloud one-to-one NAT; changed
ports or addresses are a home router or carrier-grade NAT; an address in
100.64.0.0/10 is carrier-grade NAT. These, DNS, the host's commands and the
health probes sit behind traits, so the logic is tested with fakes.

### `doctor` and `probe`

- `doctor` only reads. As root it checks the database in a child process
  running as the data directory's owner, because SQLite would otherwise leave
  root-owned files that stop the server.
- It never prints a secret: every finding is scrubbed of the values of
  secret configuration keys, the passphrase and the managed LiveKit secret.
- A port open in a firewall is not a port that works, and a machine cannot
  see its provider's firewall from inside. `doctor` talks to LiveKit's TURN
  server with a real STUN exchange, on loopback and at the public address.
  `partycast-server probe <hostname>`, run on another computer, checks from
  outside: DNS, the certificate, the discovery document, 7881/tcp, and a
  STUN answer from TURN on 3478/udp. 7882/udp answers only inside a call, so
  neither can test it, and both say so.
- Media need not go to the server's hostname: behind a proxy or CDN that
  carries only HTTPS, or with an external LiveKit, it goes to another name.
  `probe` takes it as `--media-host`, with LiveKit's ports
  (`--media-tcp-port`, `--turn-udp-port`, `--turn-tls-port`), and a failed
  media check at the server's own address says to try it. The server does
  not announce its media host: clients learn LiveKit's addresses from its
  ICE candidates inside a call, `media.livekitUrl` in discovery names where
  signaling goes rather than media, and announcing the media server to every
  anonymous caller is not worth a check its host can run with one option.
  `doctor` checks the media path at `livekit.node_ip` when it is set, the
  address LiveKit advertises; an external LiveKit's configuration holds no
  media address, so `doctor` points to `probe --media-host`.

### `backup verify`

`partycast-server backup verify <file>` proves a backup can be restored
without touching the data directory. It runs `import`'s own reading and
checks into a temporary directory created owner-only, opens the restored
database read-only, runs `PRAGMA integrity_check` and checks the key, then
removes the directory on every path, Ctrl+C included. A newer schema is
verified too, then reported as one this build cannot restore. Each failure,
from a wrong passphrase to a file that does not match the manifest, has its
own message, and the report is `doctor`'s, with `--json`. It needs no
configuration, so a host can run it wherever the copy is. A file cut short
and damage in an archive's last 64 KiB chunk are the same to age's
authentication, so both read as an incomplete copy.

### `rollback`

ADR 0015 made the pre-migration backup and kept `<executable>.previous`, but
going back was manual. `partycast-server rollback`, with the server stopped:

- goes back only to an older release kept as `.previous`;
- restores a pre-migration backup only if it was written after that release
  was replaced, which the `.previous` file's status-change time records: that
  is the backup the newer release took before migrating. Older backups
  belong to earlier upgrades;
- runs the older release's `fingerprint` first, which loads the
  configuration, and changes nothing if the older release refuses it, such
  as a `[tls]` section it does not know;
- restores with the older release's own `import --replace`, then renames
  `.previous` over the executable and keeps the newer one as
  `.rolled-back`.

## Consequences

- The quick path is `install.sh` then `setup`, with no reverse proxy and no
  Docker. Docker and Coolify stay supported; the Coolify template is the
  container equivalent of an unattended `setup`, with environment variables,
  because the host steps belong to Coolify there.
- The server now holds a TLS private key and an ACME account key in `keys/`,
  and its archives carry them. The new crates (`instant-acme`, `rcgen`,
  `tokio-rustls`, `qrcodegen`, `rustix` and their dependencies) are Apache-2.0,
  MIT or both.
- Port 443 is the server's in TLS mode; a host with another web server
  chooses reverse-proxy mode.
- Asking public STUN servers sends one UDP packet to Cloudflare and one to
  Google from `setup` and `doctor`, which say so; `doctor --offline` skips
  them.
- A configuration that uses the new keys cannot be read by 0.2.0 and
  earlier, so rolling back to those needs those keys removed first, which
  `rollback` says before changing anything.
- Nothing here has met the Phase 4 exit criterion yet: that needs a fresh
  VPS, a real DNS name and Let's Encrypt.

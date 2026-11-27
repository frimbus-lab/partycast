# Container image

`Dockerfile` builds `partycast-server` into a distroless image: glibc and CA
certificates, no shell, running as UID 65532. Out of the box it serves chat
only and needs no LiveKit; voice, cameras and screen sharing need an
external LiveKit (below). No image is published yet, so build it from the
repository root:

```sh
docker build -f deploy/docker/Dockerfile -t partycast-server .
```

`mise run test:image` builds the image and checks it.
[`compose.yaml`](compose.yaml) is a minimal example.

## Configuration

The server reads `PARTYCAST_*` variables, or a TOML file mounted read-only
and named by `PARTYCAST_CONFIG`. Unknown keys are errors. Variables override
the file, so the image's `PARTYCAST_LISTEN` and `PARTYCAST_DATA_DIR` win over
`listen` and `data_dir` in a mounted file. To change either one, set the
variable.

| Variable                     | Value                                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `PARTYCAST_ORIGIN`           | **Required.** The public address, such as `https://chat.example.com`. Changing it voids every invitation. |
| `PARTYCAST_SERVER_NAME`      | **Required.** The community name shown to people joining.                                                 |
| `PARTYCAST_LISTEN`           | `0.0.0.0:8480`, set by the image. The container port to publish or proxy to.                              |
| `PARTYCAST_DATA_DIR`         | `/data`, set by the image.                                                                                |
| `PARTYCAST_ACCESS`           | Defaults to invitations only. Leave it unset for now.                                                     |
| `PARTYCAST_CLIENT_IP_HEADER` | The header your proxy puts the client's address in. See the next section.                                 |
| `PARTYCAST_DOWNLOAD_URL`     | Optional `https://` target for the landing page's download buttons. Defaults to GitHub Releases.          |
| `PARTYCAST_BACKUP_*`         | Scheduled backups. See [Backups](#backups).                                                               |
| `RUST_LOG`                   | Log filter, `info` by default. Logs go to stderr.                                                         |

## Behind a reverse proxy

Terminate TLS at the proxy and forward HTTP, including WebSocket upgrades,
to port 8480. Do not publish 8480 on a public interface. In Coolify, expose
port 8480 and add no port mapping; Coolify's proxy reaches the container on
its Docker network.

Rate limits count requests per client address, so set
`PARTYCAST_CLIENT_IP_HEADER`. Otherwise every request appears to come from
the proxy, and all members share one budget. The server reads the header
only from loopback and private addresses, which is where a proxy runs. From
any other address the header is ignored.

- **`X-Real-IP` or `X-Forwarded-For`**: use one of these by default. The
  server takes the last `X-Forwarded-For` address, the one your proxy appended
  after it saw the connection. Both fail safe: nobody can forge them. Behind
  Cloudflare, though, they hold Cloudflare's edge address, so members who
  reach the same edge share one limit.
- **`CF-Connecting-IP`**: holds the real member address behind Cloudflare.
  Use it **only** when nothing but Cloudflare can reach your proxy. It fails
  open: a client that connects to the origin directly writes the header
  itself. That client can then evade rate limits, and can fill the store of
  pending sign-in challenges. ufw does not filter ports that Docker
  publishes, so an allowlist must live in the `DOCKER-USER` iptables chain,
  admitting only [Cloudflare's addresses](https://www.cloudflare.com/ips/) on
  80 and 443. Cloudflare Tunnel or Authenticated Origin Pulls also work.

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

## Upgrades

Run `backup` first, then rebuild the image and recreate the container on
the same volume. Migrations run on start. An older server refuses a
database written by a newer one, so roll back by importing that backup with
the older image.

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

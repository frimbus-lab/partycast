# Container image

`Dockerfile` builds `partycast-server` into a distroless image: glibc and CA
certificates, no shell, running as UID 65532. It serves chat. Media needs an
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

`/data` holds the server key (`keys/`), the SQLite database and,
eventually, attachments. All of it is owner-only, for UID 65532: the image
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

## Backups and upgrades

Until `partycast-server backup` arrives (Phase 4), stop the container and
copy the whole volume. A copy taken while the server runs can miss
SQLite's write-ahead log. The archive holds the server key, so it is
created owner-only, readable by root alone:

```sh
docker stop <container>
docker run --rm -v <volume>:/data:ro -v "$PWD":/backup busybox sh -c \
  'umask 077 && tar -czf /backup/partycast-data.tgz -C /data . &&
   chmod 600 /backup/partycast-data.tgz'
docker start <container>
```

To restore, stop the container and unpack into the volume, leaving it owned
by UID 65532 with `/data` at mode `0700`:

```sh
docker stop <container>
docker run --rm -v <volume>:/data -v "$PWD":/backup:ro busybox sh -c \
  'find /data -mindepth 1 -delete && tar -xzf /backup/partycast-data.tgz -C /data &&
   chown -R 65532:65532 /data && chmod 0700 /data'
docker start <container>
```

To upgrade, back up first, then rebuild the image and recreate the
container on the same volume. Migrations run on start. An older server
refuses a database written by a newer one, so roll back by restoring the
backup.

## Media later

Voice and screen sharing need LiveKit. This image has no `livekit-server`,
so managed mode is unavailable. Point the server at a separate LiveKit
instead:

```sh
PARTYCAST_LIVEKIT__MODE=external
PARTYCAST_LIVEKIT__URL=http://livekit:7880
PARTYCAST_LIVEKIT__API_KEY=<key>
PARTYCAST_LIVEKIT__API_SECRET=<secret>
```

Clients reach LiveKit signaling through this server, so the HTTP side
still needs only one hostname. LiveKit's own media ports must be reachable
directly (see [`docs/architecture.md`](../../docs/architecture.md#networking)).

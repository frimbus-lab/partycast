# 15. Server releases, update checks and safe upgrades

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The architecture's "Distribution and trust" section says server releases are
static binaries for x86_64 and aarch64 plus a container image, with
checksums, attestations and an SBOM, and that updates come only from GitHub
Releases. Nothing produced them yet: hosts built the image from source and
had no way to learn that a newer version existed.

Hosts run the server in two ways: as a container under an orchestrator
(Docker Compose, Coolify, Kubernetes), which replaces containers from
images; or as a binary under systemd. Migrations run at start, and an older
binary refuses a newer schema, so after an upgrade that migrates, starting
the previous version fails. Restoring a backup taken before the migration
is the only rollback, and nothing took one automatically.

## Decision

### Releases

- One version and one tag, `vX.Y.Z` (`MAJOR.MINOR.PATCH`, no
  pre-releases), cover the server and the desktop app. The release
  workflow, `release.yml` ([ADR 0014](0014-updates-and-the-tray.md)),
  fails unless the tag, the server crate and the desktop app name the same
  version (`scripts/release-version.mjs`), and each binary must report it
  (`partycast-server --version`).
- `release.yml` calls `release-server.yml` with that `version`. It builds
  static musl binaries natively on x86_64 and arm64 runners,
  `partycast-server-X.Y.Z-linux-{x86_64,aarch64}`, with
  `partycast-server-X.Y.Z.sha256` (`sha256sum` format) and an SPDX SBOM,
  and keeps them as workflow artifacts named `release-server-*`;
  `release.yml` checksums, uploads and publishes them with the desktop
  app's files. The binaries get GitHub build-provenance and SBOM
  attestations.
- The image `ghcr.io/frimbus-lab/partycast-server` is built from those same
  binaries on distroless `static` (`deploy/docker/release.Dockerfile`), so it
  runs exactly the attested binaries, and tested with `test:image`. Before
  the release is published it is pushed for linux/amd64 and linux/arm64 by
  digest only, with no tag anyone pulls. Only after `release.yml` has
  published the release does `release-server-image.yml` tag that digest
  (`docker buildx imagetools create`) and attest it in the registry. It
  always gets `X.Y.Z`; `X.Y` only if no newer `X.Y.*` release is published,
  and `latest` only if no newer release is, so a patch to an older line
  moves neither backwards (`scripts/release-image-tags.mjs`); `release.yml`
  marks the GitHub release as latest by the same rule. (`release.yml`
  refuses a version below the latest release for now; the rule keeps both
  right if backports are allowed later.) A failed release therefore leaves
  no tag behind.
- Building from source (`deploy/docker/Dockerfile`) stays supported.

### Update checks

- At start and then every 24 hours, the server fetches
  `api.github.com/repos/frimbus-lab/partycast/releases/latest`. The request
  carries a `User-Agent` of `partycast-server/<version>` and nothing else
  that identifies the server, the community or its members. It has a
  15-second limit and a 1 MiB limit on the answer.
- Versions compare as semantic versions. Drafts and pre-releases are never
  offered; a pre-release build is offered its release.
- A newer release is logged once per new version, at `warn`, with links to
  its notes and the update guide. A failed check is logged at `warn` and
  retried a day later; it never affects serving.
- `GET /api/v1/server/version` gives admins and owners the current version,
  the newest release known and whether it is newer (`docs/spec/chat.md` §7),
  under a new `ViewUpdates` permission at admin level. The desktop app's
  server settings show both, and build the release notes link from the
  version rather than trusting a URL from the server.
- Checks are on by default and off with `update_check = false`
  (`PARTYCAST_UPDATE_CHECK=false`). `partycast-server update-check` runs one
  on demand and exits 1 when GitHub cannot be reached.

### Updating

- The server never replaces itself while running, and never inside a
  container: the orchestrator owns the image, and a container that rewrote
  its own binary would diverge from it and lose the change on the next
  recreate. Hosts pin `ghcr.io/frimbus-lab/partycast-server:X.Y.Z` and bump
  the tag.
- For binaries installed from a release, `partycast-server self-update`
  downloads the newest release's binary for its architecture, checks its
  SHA-256 against the release's checksums file, writes it next to the
  executable, runs it with `--version` and requires
  `partycast-server <new version>`, keeps the current executable as
  `<executable>.previous`, and renames the new one over it with the old
  one's mode and owner, then tells the operator to restart. Until that
  restart, a second run changes nothing: it finds the executable on disk
  no longer reporting the running version, and `.previous` is only ever
  replaced by the running release. It refuses in a container (Docker or Podman marker
  files, `container` or `KUBERNETES_SERVICE_HOST` in the environment) and
  in any build that is not a static Linux release binary.
- Only `serve` migrates the database. Other commands that open it, such as
  `invite create`, refuse a database that needs migrating and say to start
  the server, so that every migration is preceded by its backup.
- Before migrating, `serve` backs up the data directory when backups have a
  passphrase, into `backup.dir` as
  `partycast-<UTC time>-pre-migration-<from>-to-<to>.tar.zst.age`. The
  newest three such backups are kept; scheduled retention ignores them. If
  that backup fails, the server stops without migrating. A new or
  up-to-date database needs none.
- Without a passphrase, the server logs a warning and migrates anyway.
- A running server holds a shared lock on its data directory, so that a
  new container can start next to the old one in a rolling update. A
  server that must migrate takes the lock exclusively for the backup and
  the migration instead, and if another server holds it, exits at once
  with an error that says to stop the other server first. It never waits.
- A release must not raise the archive `FORMAT_VERSION` together with a
  schema migration: rolling back restores the pre-migration backup with
  the previous release, which must be able to read it. A unit test pins
  the format that backup is written in.

## Consequences

- Hosts learn about releases from their logs and from the app, and can turn
  that off; the project learns nothing about who runs a server beyond what
  GitHub sees of an anonymous API request.
- Migrating without a backup when no passphrase is set favours
  availability: refusing would turn a routine image update into an outage
  for every host who never configured backups, which is most of them
  before 1.0. Migrations run in one transaction, so a failed migration
  leaves the old schema; what is lost is the rollback after a successful
  one, and the warning says how to get it. A host who needs that guarantee
  sets a passphrase, which also turns on scheduled backups.
- A failing pre-migration backup, such as a full disk, keeps a configured
  server down until it is fixed, rather than migrating without the backup
  the host asked for.
- Servers and `self-update` read releases anonymously, so the repository
  must be public before the first tag; while it is private, GitHub answers
  `releases/latest` with 404, which servers log at `info` as "no published
  release". The image package is another matter: GHCR creates it private on
  the first push, whatever the repository's visibility, so the maintainer
  makes `partycast-server` public in its package settings once the first
  release's image is pushed, before announcing the release.
- An upgrade that migrates cannot be a rolling update. The new server
  exits instead of migrating under the old one; waiting for it instead
  would only hold the new container unhealthy until the orchestrator gives
  up, and then the old one keeps running either way. Coolify, which rolls
  updates for a Docker Image resource with no published host port, keeps
  the old container and reports the deployment failed; the update guide
  says to stop the resource, then deploy, for a release whose notes
  announce a migration. Releases without a migration still roll.
- `self-update` verifies integrity against the release's own checksums over
  TLS, not the attestations; hosts who want provenance verify with
  `gh attestation verify`, which `self-update` prints. Running the new
  binary before the swap catches a wrong architecture or a truncated file,
  and `<executable>.previous` makes going back a rename while no migration
  has run. It cannot update builds from source or distribution packages.
- The update check adds rustls with ring and the system's CA certificates
  to the server, and with them the ISC license (ring, rustls-webpki,
  untrusted), which `deny.toml` now allows. It speaks TLS 1.2 and 1.3. It
  does not use `HTTPS_PROXY`: a host that reaches the internet only
  through a proxy turns checks off and follows releases another way.
- The release SBOM lists every crate in `Cargo.lock`, a superset of what the
  server binary contains.
- musl's allocator is slower than glibc's under contention; a community
  server's load is far from where that matters, and the source-built image
  keeps glibc.

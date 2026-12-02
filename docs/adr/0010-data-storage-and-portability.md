# 10. Data storage and portability

- **Status:** Accepted; superseded for profile pictures by
  [ADR 0013](0013-profile-pictures-are-small-blobs.md), and for re-encoding
  and thumbnails of attachments by [ADR 0025](0025-file-attachments.md)
- **Date:** 2026-11-26

## Context

A PartyCast server is self-hosted, like a TeamSpeak server: one host runs one
community, often on a small VPS. Hosts change providers, resize machines and
lose disks, so moving a whole community to a new machine must be routine and
safe, and nothing a community created may be held hostage by the software.
The host is also the operator. They need to understand, inspect and repair
their data without being database administrators.

ADR 0005 keeps everything in SQLite inside one data directory. This ADR adds
files (attachments, avatars, custom emoji), and defines how a community is
backed up, exported and imported.

## Decision

### One directory is the whole server

```text
<data_dir>/
  keys/          server identity and LiveKit secret, mode 0600
  partycast.db   SQLite, WAL mode: every structured record
  blobs/         files, content-addressed: blobs/sha256/ab/cd/<digest>
```

Configuration (`PARTYCAST_*`, the TOML file) is not data and stays outside.
Nothing else is written to disk; caches live in memory or in `/tmp`.

### Structured data lives in SQLite

- Tables are `STRICT`, foreign keys are enforced, and timestamps are Unix
  seconds in UTC.
- Migrations are embedded in the binary, run on start, and only move forward.
  A server refuses a database written by a newer schema.
- Writes are short transactions. Queries stay in repository modules
  (ADR 0005), so the storage engine can change without touching handlers.
- `docs/spec/data.md`, written with the first implementation, documents the
  schema. That makes the database a public, stable format any SQLite tool can
  read.

### Files are immutable, content-addressed blobs

- A file is stored once under the SHA-256 of its bytes. The name verifies the
  content, identical uploads cost nothing, and a blob never changes after it
  is written.
- Its metadata lives in SQLite: name, media type, size, image dimensions,
  uploader and digest. A message references the metadata, never a path.
- Blobs sit behind a `BlobStore` port. The local filesystem is the only
  adapter in 1.0; an S3-compatible adapter can follow without format changes.
- On upload the server enforces size limits, sniffs the real media type, and
  re-encodes images to remove metadata such as GPS positions. Thumbnails are
  blobs too.
- A blob no message or profile references is collected by a periodic sweep,
  after a grace period.
- Blobs are served with their digest as the `ETag`, as immutable, with range
  requests, and streamed rather than buffered in memory.

### Live media is never stored

Voice, screen shares and cameras pass through LiveKit and are not recorded.
Only metadata, such as who is in a voice channel, reaches the database.

### One archive format for backup, export and migration

`partycast-server export` writes a single archive, and `import` restores it
into an empty data directory. Scheduled backups write the same archive, so
every backup is also a tested migration.

```text
manifest.json    format version, software and schema versions, fingerprint,
                 creation time, record counts, and the SHA-256 and size of
                 every other file
partycast.db     a consistent snapshot (SQLite online backup), taken while
                 the server keeps running
blobs/…          every referenced blob
keys/…           the server identity
```

- The archive is a tar stream compressed with zstd, then encrypted with a
  passphrase using the age format (scrypt). It holds the server's private key
  and every message, so it is never written unencrypted.
- `import` verifies every digest before it writes anything. It migrates an
  older schema forward and refuses a newer one. It refuses a data directory
  that is not empty unless `--replace` is given.
- Moving to a new machine on the same domain is: export, copy the file,
  import, then point DNS at the new machine. The server keeps its key, so its
  fingerprint and every member's derived key (identity §5) stay the same, and
  members reconnect without noticing. Moving to a new domain needs a "server
  moved" notice, which a later specification defines.
- Export and import are property-tested as a round trip: exporting an
  imported archive yields the same manifest digests.

### Operators get tools, not manual steps

The server binary includes `backup` (scheduled, with retention), `export`,
`import`, `doctor` (permissions, `PRAGMA integrity_check`, missing or orphan
blobs, free space) and a read-only `sql` console. The container image has
no shell, so these replace manual work in the container. Every command
prints what it did, and fails with a message that says how to fix the
problem.

## Consequences

- Backup, restore and migration involve one file and two commands, the same
  on bare metal and in Docker.
- A community's data stays readable with standard tools: SQLite, tar, zstd
  and age.
- Content addressing makes integrity checks, deduplication and caching
  simple. The price is a sweep to collect unreferenced blobs.
- Encrypting every archive adds a passphrase that hosts must keep. Losing it
  makes the backups useless, so `backup` warns when no passphrase is
  configured.
- The schema becomes a documented format, so schema changes need the same
  care as protocol changes.

# 5. SQLite is the only database for 1.0

- **Status:** Accepted. Superseded in part by
  [ADR 0010](0010-data-storage-and-portability.md) (backups).
- **Date:** 2026-11-24

## Context

One server hosts one community, typically tens and at most a few hundred
members. Every extra service a host must run is another way for
self-hosting to fail.

## Decision

The server embeds SQLite through `sqlx`, in WAL mode, inside the data
directory. Backups use `VACUUM INTO` together with the attachment directory.
PostgreSQL support is deferred until real communities outgrow SQLite.

## Consequences

- Installation, backup and restore involve one directory.
- Writes are serialized. At community scale that is fine, but chat writes must
  stay short transactions.
- Adding PostgreSQL later means abstracting queries per backend; queries stay
  in repository modules to keep that possible.

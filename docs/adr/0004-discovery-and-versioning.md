# 4. Discovery document and protocol versioning

- **Status:** Accepted
- **Date:** 2026-11-24

## Context

One client connects to many independently upgraded servers, so a client and a
server of different ages will meet routinely. Clients also need the server's
identity and media endpoint before they can sign in.

## Decision

- Every server serves `GET /.well-known/partycast` without authentication. It
  lists the protocol range, server identity, media endpoint and access modes
  ([`docs/spec/discovery.md`](../spec/discovery.md)).
- Protocol compatibility is negotiated on major versions only. Within a major
  version, changes are additive, and clients ignore unknown fields and values.
- Each client release supports the server's current major version and the
  previous one.
- Clients never gate behavior on the server's software version.

## Consequences

- Breaking protocol changes are expensive by design and need an ADR.
- Optional capabilities are announced by additive discovery fields, never
  inferred from the software version.

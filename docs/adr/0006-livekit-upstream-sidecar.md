# 6. LiveKit runs as an unmodified upstream sidecar

- **Status:** Accepted; the `livekit-api` clause is superseded by [ADR 0012](0012-livekit-without-the-sdk-and-shared-instances.md)
- **Date:** 2026-11-24

## Context

Media forwarding (SFU), TURN, simulcast, dynacast and client SDKs are years of
work. Rewriting them would not improve anything users can feel, because an
SFU's job is packet forwarding, not transcoding.

## Decision

- PartyCast uses the official `livekit-server` release, unmodified and pinned.
  It runs beside `partycast-server` as a supervised child process on bare
  metal, or as a second container under Docker.
- `partycast-server` generates LiveKit's configuration, issues access tokens
  (`livekit-api` crate), receives webhooks, and proxies signaling on the main
  hostname if the Phase 0 spike confirms that works.
- Transcoding (Egress and Ingress) stays disabled.

## Consequences

- LiveKit upgrades follow its releases after the media end-to-end suite
  passes. Release notes state the bundled LiveKit version.
- Hosts open the LiveKit media ports (7881/tcp, 7882/udp, 3478/udp) in
  addition to 443/tcp.

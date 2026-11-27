# 12. LiveKit without the server SDK, and shared LiveKit instances

- **Status:** Accepted
- **Date:** 2026-11-26
- **Supersedes:** the `livekit-api` clause of [ADR 0006](0006-livekit-upstream-sidecar.md)

## Context

Voice needs three things from LiveKit: access tokens, verified webhooks and
a few `RoomService` calls (list rooms and participants, remove a
participant, change what one may publish, delete a room). Tokens and
webhook signatures are HS256 JWTs; `RoomService` is Twirp, which accepts
JSON. The `livekit-api` crate that ADR 0006 named brings about a hundred
crates for this, among them protobuf code generation, older duplicates of
the RustCrypto crates the server already uses, and an HTTP client with its
own TLS stack for the room API.

The owner also decided that one LiveKit serves several PartyCast servers
on a host. LiveKit 1.13 does not separate rooms by API key: any key can
join and administer any room. It signs every webhook with one configured
key and sends every event to every configured URL.

## Decision

- The server signs and verifies LiveKit's JWTs itself, with the `hmac` and
  `sha2` crates already in its tree, and calls `RoomService` with JSON over
  the HTTP client it already uses for the signaling proxy. It reads only the
  fields it needs from LiveKit's messages and ignores the rest.
- Rooms are named after the server's fingerprint, so servers sharing a
  LiveKit never collide, and each server acts only on its own rooms.
- Each server has its own API key. Webhooks are verified with the server's
  own key, or with a separate webhook key shared by the servers of one
  LiveKit, since LiveKit signs every webhook with a single key.
- External mode is how a shared LiveKit is deployed; managed mode keeps one
  LiveKit per server.
- `mise run test:livekit` runs the server against the real LiveKit and its
  CLI, pinned by digest, including two servers sharing one LiveKit.

## Consequences

- No protobuf toolchain or second TLS stack in the server. The hand-written
  client is held to LiveKit's behaviour by the container tests, which run
  in CI and before each LiveKit upgrade.
- Servers that share a LiveKit can reach each other's rooms and forge each
  other's webhooks. A shared LiveKit is only for servers whose hosts trust
  each other; [`spec/voice.md`](../spec/voice.md) §4 says so.

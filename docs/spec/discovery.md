# Discovery and Protocol Versioning

**Status:** Draft, frozen with protocol v1.
**Types:** [`crates/protocol/src/discovery.rs`](../../crates/protocol/src/discovery.rs),
generated into [`packages/protocol`](../../packages/protocol).
**Endpoints:** [`openapi.json`](openapi.json), generated from the server.

## Discovery document

`GET /.well-known/partycast` returns `application/json` and requires no
authentication. It is the first request a client makes to a server.

```json
{
  "protocol": { "min": 1, "max": 1 },
  "server": {
    "name": "Os Amigos",
    "key": "ed25519:A6EHv_POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg",
    "fingerprint": "pc1-kzdvvj2umnduyauf35o36k6kw462mujv",
    "softwareVersion": "0.1.0"
  },
  "media": { "features": ["voice", "camera", "screenShare"] },
  "access": ["invite"]
}
```

| Field                              | Meaning                                                                                                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `protocol`                         | Inclusive range of protocol major versions the server implements                                                              |
| `server.name`                      | Community name shown to people joining                                                                                        |
| `server.key`, `server.fingerprint` | Server identity; see [`identity.md`](identity.md)                                                                             |
| `server.softwareVersion`           | For diagnostics only. Clients MUST NOT enable or disable features based on it.                                                |
| `media`                            | Present when the server offers voice ([`voice.md`](voice.md))                                                                 |
| `media.features`                   | What it offers: `voice`, `camera`, `screenShare`, an open enum. Absent means none: show chat only.                            |
| `media.livekitUrl`                 | LiveKit URL for clients. When absent, clients use the server's own origin: the server proxies LiveKit signaling under `/rtc`. |
| `access`                           | Allowed ways to join: `invite`, `request`, `password`, `open`. An empty list means the server is closed.                      |

## Client checks

Before signing in, a client MUST:

1. Check that `server.fingerprint` equals the fingerprint pinned from the
   invitation, or recorded when the server was first joined.
2. Check that `server.key` hashes to `server.fingerprint`.
3. Choose the highest protocol version in both its own range and the
   server's. If the ranges do not overlap, the client tells the user whether
   the app or the server needs an update.

## Compatibility rules

- Within a major version, changes are **additive only**: new optional fields
  and new enum values. Clients MUST ignore unknown fields and unknown enum
  values instead of failing.
- Renaming, removing or changing the meaning of a field requires a new major
  version.
- A client release MUST support the server's current major version and the
  previous one.

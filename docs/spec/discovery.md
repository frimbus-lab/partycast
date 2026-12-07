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
  "access": ["invite"],
  "identity": { "features": ["devices"] }
}
```

| Field                              | Meaning                                                                                                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `protocol`                         | Inclusive range of protocol major versions the server implements                                                              |
| `server.name`                      | Community name shown to people joining                                                                                        |
| `server.key`, `server.fingerprint` | Server identity; see [`identity.md`](identity.md)                                                                             |
| `server.softwareVersion`           | For diagnostics only. Clients MUST NOT enable or disable features based on it.                                                |
| `media`                            | Present when the server offers voice ([`voice.md`](voice.md))                                                                 |
| `media.features`                   | What it offers: `voice`, `camera`, `screenShare`, `watchLinks`, an open enum. Absent means none: show chat only.              |
| `media.livekitUrl`                 | LiveKit URL for clients. When absent, clients use the server's own origin: the server proxies LiveKit signaling under `/rtc`. |
| `access`                           | Allowed ways to join, an open enum: `invite`, `request`, `password`, `open`. An empty list means the server is closed.        |
| `identity.features`                | Identity features the server offers, an open enum (below). Absent, like an absent `identity`, means none.                     |

### Media features

`voice`, `camera` and `screenShare` are voice channels and what members
publish in them ([`voice.md`](voice.md) §6). `watchLinks` means members who
share a screen may invite browser guests to watch it (voice.md §8); it is
listed only with `screenShare`. Clients that predate a feature ignore it, as
every client ignores unknown values of an open enum.

### Access modes

Every mode a server lists is one it accepts ([`joining.md`](joining.md) §2,
§4); the modes are alternatives, so a client offers each one listed.

- `invite`: an invitation link or code, when the host's configuration lists
  it. Invitations are accepted whether or not it is listed.
- `request`: only a nickname; the person joins as a new member who waits
  for approval. Listed when the host's configuration lists it.
- `password`: the server password. Listed exactly when a password is set,
  whatever the configuration says.
- `open`: joining as a full member without approval. No server offers it
  yet; one configured with it refuses to start.

### Identity features

- `devices`: the server lists a member's keys as devices, which the member
  renames and revokes with step-up proofs and moderators revoke
  ([`chat.md`](chat.md) §11, identity §11 and §12).
- `pairing`: a member opens pairing slots on the server, which relays the
  linking of a new device ([`joining.md`](joining.md) §6, identity §15).
- `inbox`: a member's keys leave sealed messages for each other
  ([`chat.md`](chat.md) §13, identity §16).
- `recovery`: members commit a recovery phrase, change it under the
  seven-day rules, store a sealed snapshot of their servers, and recover
  their membership with it ([`chat.md`](chat.md) §14,
  [`joining.md`](joining.md) §7, identity §14).
- `recoveryLinks`: members make device invitations, admins and the host make
  recovery links, and keys sign in with `enroll` to join an existing member
  ([`joining.md`](joining.md) §5, [`chat.md`](chat.md) §11 and §12).

A server lists only what it implements. A client that finds no `devices`
says that the server needs an update before this device can manage its
devices there; one that finds no `pairing`, `inbox`, `recovery` or
`recoveryLinks` does not link devices through it, keep devices up to date
through it, commit or recover a phrase there, or offer recovery links there,
and never falls back to copying a seed between devices
([ADR 0029](../adr/0029-linked-devices-are-separate-keys-on-each-server.md)).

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

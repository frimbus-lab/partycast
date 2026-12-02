# Identity Additions: Devices and Recovery

**Status:** Accepted design, **not yet normative.** ADRs 0029 to 0035 were
accepted on 2026-12-02. Each pull request of the plan moves its part of this
draft into the normative files as it implements it: §1 to §8 become new
sections of `identity.md`, §9 to §12 go into `joining.md`, `chat.md`,
`realtime.md`, `discovery.md` and `data.md`, and the vectors of §15 go into a
new file, `test-vectors/identity-devices-v1.json`. This draft is kept on a
branch, outside `main`.

**Decisions:** [ADR 0029](../../adr/0029-linked-devices-are-separate-keys-on-each-server.md)
(model), [0030](../../adr/0030-pairing-through-a-joined-server.md) (pairing),
[0031](../../adr/0031-the-device-list-and-revocation.md) (revocation),
[0032](../../adr/0032-linked-devices-keep-each-other-up-to-date.md) (sibling
messages), [0033](../../adr/0033-the-recovery-phrase.md) (phrase),
[0034](../../adr/0034-admin-recovery-links.md) (recovery links),
[0035](../../adr/0035-the-server-password.md) (password).

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.
Notation is that of identity §1 and §2: `b64u`, `b32l`, `LF` (`0x0A`),
public keys as `ed25519:` + `b64u`, fingerprints, nonces and origins.

## 0. Compatibility

This proposal is **additive**:

- The master seed, the member key derivation (identity §5), the member and
  server messages (§6) and the handshake (§7) are unchanged. Every value in
  `identity-v1.json` stays valid, and that file does not change.
- Everything new is new messages, new endpoints, new optional fields and new
  enum values, announced by a new optional discovery field (§11). Protocol
  major version 1 is kept (ADR 0004).
- **A v1 client and a server with these additions** work as today. The
  client never sees the new endpoints. Its member may gain other keys from
  other devices; that changes nothing for it, except that it may be closed
  with `4009` (§10), which it treats as a network failure, and is then
  refused with `401` and shows that it is signed out.
- **A new client and a server without them:** discovery has no
  `identity.features`. The client can neither link a device, nor revoke one,
  nor commit a phrase there, and says so: "Os Amigos runs an older PartyCast
  server; ask its host to update it so this device can use it." It never
  falls back to copying a seed. Password joins are offered only where
  `access` lists `password`.
- **Existing members on upgrade** keep their key, which becomes a device key
  with no label and `enrolledVia: unknown`. They have no phrase until they
  make one.

These additions are published as identity specification version 1, with a
second vector file: no derivation and no existing vector changes.

## 1. Primitives added

| Primitive         | Definition                                                                                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Key agreement     | X25519 (RFC 7748). Implementations MUST reject an all-zero shared secret (RFC 7748 §6.1).                                                                              |
| AEAD              | ChaCha20-Poly1305 (RFC 8439), 32-byte key, 12-byte nonce, 16-byte tag                                                                                                  |
| Hybrid encryption | HPKE (RFC 9180), base mode, suite DHKEM(X25519, HKDF-SHA256) `0x0020`, HKDF-SHA256 `0x0001`, ChaCha20-Poly1305 `0x0003`                                                |
| Password hash     | Argon2id (RFC 9106), version `0x13`                                                                                                                                    |
| Phrase encoding   | BIP-39 entropy encoding with the English word list, 128-bit entropy only                                                                                               |
| `c32(x)`          | Crockford base32, alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, unpadded. Decoders accept lowercase, read `I` and `L` as `1` and `O` as `0`, and ignore `-` and spaces. |
| `HKDF(ikm, s, i)` | HKDF-SHA256 with input key material `ikm`, ASCII salt `s`, info `i` (UTF-8), output 32 bytes                                                                           |
| `msg(a, b, …)`    | The UTF-8 lines `a`, `b`, … joined with `LF`, with no trailing `LF`                                                                                                    |

**Libraries.** Rust: `ed25519-dalek`, `hkdf` and `sha2` (already used),
`x25519-dalek` (BSD-3-Clause), `chacha20poly1305` (MIT OR Apache-2.0),
`hpke` (MIT OR Apache-2.0) and, on the server only, `argon2`
(MIT OR Apache-2.0); every licence is in `deny.toml`'s allow list. TypeScript:
`node:crypto` provides X25519, HKDF, SHA-256 and `chacha20-poly1305`; HPKE is
either `@hpke/core` with `@hpke/dhkem-x25519` and `@hpke/chacha20poly1305`
(MIT) or a small RFC 9180 base-mode implementation on `node:crypto` tested
against the RFC's own vectors. The BIP-39 encoding is about 60 lines in each
language, tested against the BIP-39 reference vectors; `@scure/bip39` (MIT)
is an alternative in TypeScript. **The word list's licence needs checking:**
BIP-39's text states none, while `@scure/bip39` ships the list under MIT.

## 2. Device keys

A device keeps one master seed (identity §4) and derives from it:

| Key                    | Derivation                                                                        | Seen by                                                                        |
| ---------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Member key, per server | identity §5, unchanged                                                            | That server                                                                    |
| Sibling signing key    | Ed25519 with seed `HKDF(master_seed, "partycast/v1/sibling-sign", "")`            | The person's other devices only, inside pairing (§5) and sibling messages (§6) |
| Sibling box key        | X25519 with private key `HKDF(master_seed, "partycast/v1/sibling-box", "")`       | The same                                                                       |
| Device id              | `b64u(SHA-256(msg("partycast-device-id-v1", sibling signing public key))[0..16])` | The same                                                                       |

Sibling keys are the same on every server, so a device MUST NOT send them,
or its device id, to a server outside a sealed payload.

## 3. Step-up proofs

Some requests (§9) carry a fresh signature by the session's own member key.
The client requests a challenge (joining §2) and signs:

```text
step-up message = msg("partycast-step-up-v1", origin, fingerprint,
                      server_nonce, client_nonce, issued_at, action, subject)
```

| `action`           | `subject`                                              |
| ------------------ | ------------------------------------------------------ |
| `deviceInvitation` | empty                                                  |
| `revokeDevice`     | the device id on this server (§9), decimal             |
| `renameDevice`     | the device id, decimal, `LF`, the new label            |
| `recovery`         | the new commitment (§7.3), or `-` to remove the phrase |
| `approveRecovery`  | the pending commitment being approved (§9)             |

The request sends `PartyCast-Proof: <server_nonce> <signature>`. The server
takes the challenge (single use, identity §7 step 5), rebuilds the message
from its own origin, fingerprint, stored values, the route's action and the
request's subject, and verifies it with the **session's** key. Every failure
is `401 authentication_failed`. The desktop main process signs a step-up
message only after the person confirms the action in a native dialog.

## 4. Device invitations and recovery links

A **device invitation** and a **recovery link** are rows of one kind: a code
bound to an existing member.

- The code is `b32l` of 16 random bytes (26 characters). Servers store only
  `SHA-256(code)`.
- A device invitation is made by the member for themselves, expires after at
  most 30 days (default 30 days), and is used once.
- A recovery link is made by an admin or the host for another member,
  expires after at most 7 days (default 24 hours), is used once, and may sign
  out the member's other devices when redeemed.
- A recovery link is shared as `<origin>/r/<code>#<fingerprint>` or
  `partycast://<host>[:<port>]/r/<code>#<fingerprint>`, under the rules of
  joining §1 with `/r/` for `/i/`. `GET /r/<code>` serves the same landing
  page for every well-formed code, as `/i/` does. Device invitations are
  never shown as links.

Redeeming either is a sign-in (joining §2) with `enroll: { "code" }` instead
of `join`; see §9.

## 5. Pairing

### 5.1 Codes

The host device opens a slot on a relay server (§9). The slot is `c32` of 5
random bytes, 8 characters.

```text
short code = slot[0..4] "-" slot[4..8] "@" host [":" port]
app link   = "partycast://" host [":" port] "/link/" slot "#" fingerprint
K7QM-4XRT@amigos.example.com
partycast://amigos.example.com/link/K7QM4XRT#pc1-kzdvvj2umnduyauf35o36k6kw462mujv
```

The relay's origin is `https://host[:port]`, or `http://` for a loopback host
(identity §2); a code whose origin is invalid MUST be rejected. With the app
link, the guest pins the fingerprint as for an invitation. With the short
code, it takes the fingerprint from discovery; the comparison of §5.3, not
the relay's identity, authenticates the peer.

### 5.2 Relay frames

Both devices connect to `wss://<host>/api/v1/pairing/<slot>`. Frames are JSON
text.

| From  | `type`  | Fields   | Meaning                                                                 |
| ----- | ------- | -------- | ----------------------------------------------------------------------- |
| host  | `host`  | `token`  | First frame: the session token of the member who opened the slot        |
| guest | `guest` |          | First frame                                                             |
| relay | `peer`  |          | To the host: a guest arrived                                            |
| any   | `data`  | `data`   | `b64u` bytes, forwarded unchanged to the other side                     |
| relay | `end`   | `reason` | `expired`, `peerLeft`, `tooLarge`; the relay then closes the connection |

A slot admits one host and one guest, lives 10 minutes from creation, and
closes when either side disconnects. The relay forwards at most 64 frames
of at most 256 KiB in each direction, 2 MiB in all.

### 5.3 Handshake

`data` frames carry these JSON messages, in order. `A` is the host, `G` the
guest; `a`, `g` are fresh X25519 key pairs; `nA`, `nG` fresh 32-byte nonces.

1. G → A: `{"t":"commit","commit":b64u(SHA-256(msg("partycast-pair-commit-v1", b64u(G_pub), b64u(nG))))}`
2. A → G: `{"t":"offer","key":b64u(A_pub),"nonce":b64u(nA)}`
3. G → A: `{"t":"reveal","key":b64u(G_pub),"nonce":b64u(nG)}`. A MUST check
   the commitment and abort on mismatch.

Then both compute:

```text
T      = SHA-256(msg("partycast-pair-v1", slot, relay_origin,
                     b64u(A_pub), b64u(G_pub), b64u(nA), b64u(nG)))
shared = X25519(own private key, peer public key)
okm    = HKDF-SHA256(IKM = shared, salt = T, info = "partycast-pair-keys-v1", L = 68)
k_AG   = okm[0..32]    # host to guest
k_GA   = okm[32..64]   # guest to host
sas    = uint32_be(okm[64..68]) mod 1000000, as six digits with leading zeros
```

Both devices show `sas` as two groups of three digits ("048 213"). Each main
process asks, in a native dialog, whether the other screen shows the same
digits. A "no", a timeout of 2 minutes, or a failed check ends the pairing
on both sides, and the host's dialog says that someone may have tried to
intercept it.

### 5.4 Encrypted messages

After both confirm, every `data` frame is
`ChaCha20-Poly1305(key, nonce = 0x00000000 ‖ uint64_be(counter), aad = T, plaintext)`,
with a counter per direction starting at 0. A plaintext is UTF-8 JSON of at
most 192 KiB. Any decryption failure ends the pairing.

1. G → A: `{"t":"confirmed","device":<Sibling>}`
2. A → G: `{"t":"bundle",…}` (below), then zero or more
   `{"t":"picture","data":b64u(PNG)}` (the default picture).
3. G → A, for each server: `{"t":"enrolled","fingerprint","keyId"}` or
   `{"t":"failed","fingerprint","error"}`, then `{"t":"done"}`.

`Sibling` is `{ "deviceId", "label", "signKey": "ed25519:…", "boxKey": b64u(32) }`.

The bundle:

| Field      | Content                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`        | `1`                                                                                                                                                     |
| `from`     | The host's `Sibling`                                                                                                                                    |
| `devices`  | The host's directory: every other `Sibling`, with `linkedBy` (device id), `linkedAt`, and `keys`, a map of fingerprint to key id (§9)                   |
| `servers`  | `[{ origin, fingerprint, key, name, addedAt, invitation?, invitationExpiresAt? }]`; no `invitation` for a server not reached yet (ADR 0032 delivers it) |
| `recovery` | `{ "key": "ed25519:…", "boxKey": b64u(32) }`, the phrase's public keys, or absent                                                                       |
| `profile`  | The default nickname, and which fields are custom per server (ADR 0016)                                                                                 |
| `settings` | The settings export of ADR 0011, without keys and without what belongs to the computer (audio and video devices, window, local fonts)                   |

## 6. Sibling messages

A sibling message is posted on server `S` (fingerprint `fp`) from one of a
member's keys to another (§9).

```text
payload  = UTF-8 JSON: { "v": 1, "id": b64u(16 random bytes), "server": fp,
                         "from": device id, "to": device id, "sentAt": seconds,
                         "type": …, "body": … }
signed   = { "payload": b64u(payload),
             "signature": b64u(Ed25519(sender sibling signing key,
                                       msg("partycast-sibling-v1", b64u(payload)))) }
sealed   = HPKE.SealBase(pkR = recipient sibling box key,
                         info = msg("partycast-sibling-v1", fp), aad = "",
                         pt = UTF-8 JSON of signed)
wire     = b64u(enc ‖ ct)
```

The recipient MUST verify that the signature is by a sibling in its
directory, that `server` is this server's fingerprint, that `to` is its own
device id, and that `id` was not seen in the last 30 days; otherwise it
drops the message silently.

| `type`          | `body`                                                                |
| --------------- | --------------------------------------------------------------------- |
| `serverJoined`  | `{ origin, fingerprint, key, name, invitation, invitationExpiresAt }` |
| `serverLeft`    | `{ fingerprint }`                                                     |
| `deviceKey`     | `{ fingerprint, keyId }`: the sender's key id on that server          |
| `directory`     | `{ devices: [Sibling with linkedBy, linkedAt, keys, revokedAt?] }`    |
| `deviceRevoked` | `{ deviceId, revokedAt }`                                             |
| `profile`       | `{ nickname?, picture?: digest on the sending server }`               |
| `recovery`      | `{ key, boxKey }` or `null`: the phrase changed or was removed        |

## 7. Recovery phrase

### 7.1 Encoding

`E` is 16 bytes from a secure random source. Following BIP-39: append the
first 4 bits of `SHA-256(E)` to its 128 bits; split the 132 bits into twelve
11-bit big-endian integers; each indexes the BIP-39 English list. Words are
joined with one space. A decoder lowercases, splits on white space, accepts
any word by its first four letters when they are unique in the list (they
always are in the English list), and MUST reject a wrong count, an unknown
word or a wrong checksum.

### 7.2 Keys

```text
recovery key      = Ed25519 with seed HKDF(E, "partycast/v1/recovery-sign", "")
recovery box key  = X25519 with private key HKDF(E, "partycast/v1/recovery-box", "")
```

Devices keep both **public** keys, never `E` or the private keys.

### 7.3 Commitment

```text
commitment = b64u(SHA-256(msg("partycast-recovery-commitment-v1",
                               fingerprint, recovery_key)))
```

with `recovery_key` in its `ed25519:` form. It differs per server; without
the recovery key, servers cannot tell that two commitments belong to one
person.

### 7.4 Recovering

The client requests a challenge (joining §2) and signs, for the same
challenge:

```text
recover message = msg("partycast-recover-v1", origin, fingerprint,
                      server_nonce, client_nonce, issued_at, device_key)
```

with the recovery key, where `device_key` is the new device's member key for
this server, and signs the ordinary member message (identity §6) with that
member key. Both go in `POST /auth/recover` (§9). A commitment replaced in the
same request needs no further proof: the recover message proves the phrase.

### 7.5 Checking a phrase

A device checks a typed phrase by decoding it (§7.1), deriving the recovery
key (§7.2) and comparing its public key, byte for byte, with the one the
device keeps. It MUST NOT contact a server to do so, and MUST erase `E` and
the private key afterwards. A device that keeps no recovery public key
cannot check a phrase and MUST say so rather than report a mismatch.

### 7.6 Snapshot

```text
plaintext = UTF-8 JSON { "v": 1, "writtenAt": seconds,
                         "servers": [{ origin, fingerprint, key, name }] },
            followed by spaces up to the next multiple of 4096 bytes
sealed    = HPKE.SealBase(pkR = recovery box key,
                          info = msg("partycast-recovery-snapshot-v1", fingerprint),
                          aad = "", pt = plaintext)
wire      = b64u(enc ‖ ct), at most 64 KiB decoded
```

A device writes a snapshot to every server whenever its list of servers
changes. **Needs review:** the snapshot is not signed. Forging one needs the
recovery box public key, which only the person's devices hold; a server could
still replay an older snapshot, which loses only newer servers.

## 8. Server password

```text
normalized = NFC(password)              # 8 to 128 characters after normalizing
hash       = Argon2id(password = UTF-8(normalized), salt = 16 random bytes,
                      m = 19456 KiB, t = 2, p = 1, length = 32)
stored     = PHC string, e.g. "$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>"
```

The server verifies with the parameters in the stored string, and rehashes
with its current parameters after a correct password when they differ.

## 9. HTTP additions

Every endpoint is under `/api/v1`. "Proof" means a step-up proof (§3) is
required. Rank rules are those of kicking (chat.md §1).

### Sign-in (joining §2)

`POST /auth/session` gains two optional forms:

- `enroll: { "code" }` instead of `join`. A key that is no member, and is
  not a revoked key of another member, joins the code's member. A revoked
  key of the same member is re-enrolled. A key of another member is
  `409 key_in_use`. An unknown, expired, used or revoked code is
  `403 invitation_invalid`. The response's `member` is the existing member.
  A recovery link created with `signOutDevices` revokes every other key of
  the member in the same transaction.
- `join: { "password", "nickname" }` without `invitation`, when the server
  has a password (§8, ADR 0035).
- `join: { "nickname" }` alone, when `access` lists `request`: the person
  joins as a `newMember` (ADR 0024) under the limits of a password join.
  A join with neither an invitation nor a correct password, on a server
  without `request`, is `403 invitation_invalid`.

`label` (optional, 1 to 32 characters, the nickname rules) names the device
in either form.

`POST /auth/recover`:

```json
{
  "serverNonce": "…",
  "recoveryKey": "ed25519:…",
  "recoverySignature": "…",
  "key": "ed25519:…",
  "signature": "…",
  "label": "Desktop",
  "signOutDevices": true,
  "newCommitment": "…"
}
```

Response: the `Session` of joining §2, plus `snapshot` when the member has
one. Any failure, including no member with that commitment, is
`401 authentication_failed`. A `key` that is a key of another member is
`409 key_in_use`.

### Devices

| Endpoint                                | Who           | Body / result                                                           |
| --------------------------------------- | ------------- | ----------------------------------------------------------------------- |
| `GET /me/devices`                       | member        | `[Device]`                                                              |
| `PATCH /me/devices/{id}`                | member, proof | `{ label }` → `Device`                                                  |
| `DELETE /me/devices/{id}`               | member, proof | `204`; `409 last_device` for the member's only key                      |
| `POST /me/device-invitations`           | member, proof | `{ expiresIn? }` (seconds, at most 30 days) → `{ id, code, expiresAt }` |
| `GET /members/{id}/devices`             | moderator     | `[Device]`                                                              |
| `DELETE /members/{id}/devices/{device}` | moderator     | `204`; may remove the last key                                          |

`Device` is `{ id, label?, enrolledVia, addedAt, addedBy?, lastSeenAt?, current }`:
`id` is the key's stable id on this server; `enrolledVia` is `join`,
`device`, `recoveryLink`, `recoveryPhrase` or `unknown` (an open enum);
`addedBy` is the id of the key whose invitation was used; `lastSeenAt` is the
last sign-in, in whole days; `current` marks the session's own key. The public
key is not listed.

### Sibling messages

| Endpoint                | Who    | Body / result                                                                             |
| ----------------------- | ------ | ----------------------------------------------------------------------------------------- |
| `POST /me/inbox`        | member | `{ toKey, sealed }` → `201 { id }`; `toKey` is a `Device.id` of another key of the member |
| `GET /me/inbox`         | member | `[{ id, fromKey, sealed, createdAt }]` for the session's key, oldest first                |
| `DELETE /me/inbox/{id}` | member | `204`                                                                                     |

At most 64 KiB per `sealed`, 200 waiting per recipient, 30 days, 60 posts per
minute per member.

### Recovery

| Endpoint                             | Who           | Body / result                                                              |
| ------------------------------------ | ------------- | -------------------------------------------------------------------------- |
| `GET /me/recovery`                   | member        | `Recovery`                                                                 |
| `PUT /me/recovery`                   | member, proof | `{ commitment }` → `200 Recovery` at once, or `202 Recovery` when it waits |
| `DELETE /me/recovery`                | member, proof | `202 Recovery` with `pending`                                              |
| `POST /me/recovery/pending/approval` | member, proof | `200 Recovery`: a second device approves a pending first phrase            |
| `DELETE /me/recovery/pending`        | member        | `204`: cancels a pending change                                            |
| `PUT /me/recovery/snapshot`          | member        | `{ sealed }` → `204`                                                       |
| `DELETE /members/{id}/recovery`      | admin         | `204`: removes the phrase and any pending change at once                   |

`Recovery` is `{ set, createdAt?, pending?: { action, effectiveAt, requestedBy, approvable } }`:
`action` is `set`, `replace` or `remove`; `requestedBy` is the `Device.id`
of the key that asked; `approvable` says whether the session's key may
approve it now.

A change waits seven days (`202`, `pending`) unless one of these holds:

- **A first phrase from a member's only device.** No phrase is set, and the
  session's key has been the member's only key, counting `revoked_keys`, for
  the last seven days or since the member's first key was added.
- **A second device approves a first phrase.** The pending action is `set`,
  the approving key differs from the key that asked, and both keys were added
  at least seven days before the approval. The proof's subject is the pending
  commitment. Anything else is `403 approval_not_allowed`. A device SHOULD
  approve only a commitment that matches the recovery key a sibling sent it
  (§6), and approves on every server the two devices share.
- **The old phrase replaces itself** in `POST /auth/recover` (§7.4).

Replacing or removing an existing phrase cannot be approved by devices: the
phrase outranks them (ADR 0033). A pending commitment proves nothing until it
takes effect: `POST /auth/recover` ignores it. A new request replaces the
member's pending change. A pending change is applied when it is due, at the
next request that reads it. Revoking the key that asked for it, a recovery,
or an admin's removal cancels it.

### Recovery links

| Endpoint                            | Who   | Body / result                                                                                   |
| ----------------------------------- | ----- | ----------------------------------------------------------------------------------------------- |
| `POST /members/{id}/recovery-links` | admin | `{ expiresIn?, signOutDevices? }` (default 24 hours, true) → `{ id, link, appLink, expiresAt }` |
| `GET /recovery-links`               | admin | Unused, unexpired links: `[{ id, memberId, createdBy, createdAt, expiresAt, signOutDevices }]`  |
| `DELETE /recovery-links/{id}`       | admin | `204`                                                                                           |

Admins may create links for members ranked below them, owners for anyone.
Creating a link revokes the member's earlier unused recovery links.
`partycast-server recovery-link create --member <id> [--expires 24h]
[--keep-devices]` prints a link from the host's command line.

### Pairing relay

| Endpoint              | Who    | Body / result                                                                       |
| --------------------- | ------ | ----------------------------------------------------------------------------------- |
| `POST /pairing`       | member | `201 { slot, expiresAt }`; one open slot per member                                 |
| `GET /pairing/{slot}` | anyone | WebSocket (§5.2); `404 not_found` for an unknown or closed slot, before the upgrade |

Upgrades are rate-limited per client address (10 a minute).

### Server password

| Endpoint                  | Who   | Body / result                             |
| ------------------------- | ----- | ----------------------------------------- |
| `GET /server/access`      | admin | `{ password: { set, role, changedAt? } }` |
| `PUT /server/password`    | admin | `{ password, role? }` → `204`             |
| `DELETE /server/password` | admin | `204`                                     |

### New errors

| Status | `error`                | Meaning                                                                          |
| ------ | ---------------------- | -------------------------------------------------------------------------------- |
| 403    | `device_revoked`       | This key was revoked from its member; link the device again                      |
| 403    | `password_incorrect`   | The server password is wrong                                                     |
| 403    | `approval_not_allowed` | This key asked for the change, or one of the two keys is younger than seven days |
| 409    | `key_in_use`           | The key belongs to another member; leave that membership first                   |
| 409    | `last_device`          | The member's only key cannot be revoked; leave instead                           |

### Audit log

New actions: `deviceAdded` (detail: `enrolledVia`), `deviceRevoked` (target:
the member; detail: the device id), `recoverySet`, `recoveryChangeRequested`,
`recoveryApproved`, `recoveryReplaced`, `recoveryRemoved`, `memberRecovered` (detail: `phrase` or
`link`), `recoveryLinkCreated`, `recoveryLinkRevoked`, `passwordSet` and
`passwordRemoved`. No entry contains a code, a key or a password.

## 10. Realtime additions

| `type`            | Fields     | To                                                    |
| ----------------- | ---------- | ----------------------------------------------------- |
| `devicesUpdated`  | `devices`  | The member's own connections, after any device change |
| `recoveryUpdated` | `recovery` | The member's own connections                          |
| `inbox`           | `message`  | The recipient key's connections only                  |

Close code `4009`: this device's key was revoked. Do not reconnect.

## 11. Discovery additions

```json
"identity": { "features": ["devices", "pairing", "inbox", "recovery", "recoveryLinks"] }
```

An open enum; absent means none. `access` lists `password` exactly when a
password is set.

## 12. Database: migration 0010

- `member_keys` is rebuilt as `id INTEGER PRIMARY KEY AUTOINCREMENT`,
  `public_key TEXT NOT NULL UNIQUE`, `member_id`, `added_at`, `label TEXT`,
  `enrolled_via TEXT NOT NULL DEFAULT 'unknown'`, `added_by INTEGER`
  (a key id, no foreign key), `last_seen_at INTEGER`. Rows keep their order;
  `sessions.public_key` keeps referencing `public_key`.
- `revoked_keys (public_key TEXT PRIMARY KEY, member_id INTEGER NOT NULL
  REFERENCES members ON DELETE CASCADE, key_id INTEGER NOT NULL, revoked_at,
  revoked_by INTEGER)`.
- `device_invitations (id AUTOINCREMENT, code_hash BLOB UNIQUE, member_id
  REFERENCES members ON DELETE CASCADE, kind TEXT CHECK (kind IN ('device',
  'recovery')), created_by INTEGER, created_by_key INTEGER, created_at,
  expires_at NOT NULL, sign_out_devices INTEGER NOT NULL DEFAULT 0,
  used_at, used_by_key, revoked_at)`.
- `recovery (member_id PRIMARY KEY REFERENCES members ON DELETE CASCADE,
  commitment BLOB UNIQUE, created_at, created_by_key, pending_action TEXT
  CHECK (pending_action IN ('set', 'replace', 'remove')),
  pending_commitment BLOB, pending_at, pending_by_key, snapshot BLOB,
  snapshot_at)`.
- `inbox (id AUTOINCREMENT, member_id REFERENCES members ON DELETE CASCADE,
  to_key INTEGER NOT NULL REFERENCES member_keys (id) ON DELETE CASCADE,
  from_key INTEGER NOT NULL, sealed BLOB NOT NULL, created_at, expires_at)`.
- `server_secrets (id INTEGER PRIMARY KEY CHECK (id = 1), password_hash TEXT,
  password_role TEXT NOT NULL DEFAULT 'newMember', password_changed_at)`.
- `banned_keys` gains the revoked keys of a banned member.

Pairing slots, challenges and rate limits stay in memory. Archives (data.md
§3) carry the new tables unchanged; `server_secrets` is safe there because
archives are always encrypted. Attachments (draft pull request #42) take
migration 0009; this proposal takes 0010 and must be renumbered if that
changes.

## 13. Security considerations

| Attacker                                       | Can                                                                                                                                                                                            | Cannot                                                                                                                                                                                                |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A hostile server the person joined             | See its own member's keys, labels, device count and activity; refuse or delay sibling messages and snapshots; replay an old snapshot; occupy a pairing slot it relays and so abort the pairing | Read sibling messages, snapshots or pairing traffic; forge any of them; learn the person's other servers; use a revealed recovery key elsewhere; enroll a device                                      |
| A hostile network                              | What TLS allows (identity §8); deny service                                                                                                                                                    | Pair in the middle except with probability 10⁻⁶ per visible attempt                                                                                                                                   |
| A stolen, unlocked device                      | Everything the device could do: use every membership, link a new device, revoke the owner's other devices, ask for a first phrase or a phrase change (pending 7 days)                          | Learn the phrase; set or replace one at once, even by linking a device of its own or revoking the owner's first; outlast a recovery with the phrase, which revokes it and cancels its pending changes |
| A stolen backup of the device's data directory | With the OS keystore: nothing. Without one (Linux without a keyring, ADR 0008): the seed, hence every membership, until the device is revoked                                                  | Learn the phrase, which is never stored                                                                                                                                                               |
| A compromised renderer (ADR 0008)              | Use the session tokens it holds, as today: read, write, kick if a moderator                                                                                                                    | Create a device invitation, revoke a device or change the phrase without the person confirming a native dialog; see the phrase; see sibling or pairing keys                                           |
| A persuasive stranger                          | Talk an admin into a recovery link                                                                                                                                                             | Do so unseen: the dialog warns on recent activity, the audit log and the member's devices show it                                                                                                     |
| A server-password guesser                      | Five guesses per address per 15 minutes                                                                                                                                                        | Lock everyone out; make the server compute more than two hashes at once                                                                                                                               |

**Out of scope:** end-to-end encryption of chat, merging two members of one
person, linking without any reachable server, hardware-backed keys, and
moderation timeouts (listed under Moderation in the roadmap, not in Phase 5).

**Needs external review (Phase 8):** the pairing commitment and comparison
(§5.3), the unsigned snapshot (§7.6), the reuse of one recovery key across
servers behind per-server commitments (§7.3), and the step-up binding (§3).

## 14. Failure cases, in plain language

| Case                                          | What the person sees                                                                                           |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| No server reachable for pairing               | "Linking needs one of your servers to be online. None answers right now."                                      |
| A server unreachable while linking            | "Linked on 4 of 5 servers. Os Amigos will follow when it is back online and one of your devices is."           |
| Digits do not match                           | "The numbers did not match, so nothing was shared. Someone may have tried to intercept the link. Start again." |
| A server too old                              | "Os Amigos runs an older PartyCast server. Ask its host to update it to use this device there."                |
| The key already belongs to another membership | "This computer already joined Os Amigos separately. Leave that membership to link it, or keep both."           |
| This device was revoked                       | "This device was signed out of Os Amigos from another of your devices."                                        |
| Phrase wrong                                  | "One of the words is wrong" (checksum), or "This phrase does not belong to a member of Os Amigos."             |
| Revocation pending                            | "Revoked on 4 of 5 servers. Os Amigos is unreachable; the laptop can still use it until it comes back."        |
| Password wrong, rate-limited                  | "That password is not right." Then: "Too many tries. Try again in 12 minutes."                                 |
| A first phrase that waits                     | "This phrase starts working on 9 December. To use it now, approve it on Laptop."                               |
| Checking a phrase                             | "These words match your recovery phrase." or "These words are not your recovery phrase. Nothing was changed."  |

## 15. Test vectors needed

`test-vectors/identity-devices-v1.json`, generated by the Rust reference
implementation from fixed seeds and checked by `mise run vectors:check`:

1. Sibling signing and box public keys and the device id from the v1 master
   seed vector.
2. Step-up messages and signatures for each action, `approveRecovery`
   included.
3. Device invitation code from fixed bytes; links accepted and rejected.
4. Pairing: slot encodings, Crockford decoding cases (lowercase, `I`, `L`,
   `O`, hyphens) and rejections; commitment, transcript `T`, both keys and
   the comparison code from fixed key pairs and nonces; the first encrypted
   message of each direction; an all-zero shared secret to reject.
5. Sibling message: payload, signature and HPKE ciphertext with a fixed
   ephemeral key (`DeriveKeyPair` from a fixed `ikmE`), and rejections (wrong
   server, wrong recipient, unknown signer).
6. Recovery phrase: entropy to words and back, including the BIP-39
   all-zero and all-one entropies; prefix decoding; wrong checksum, wrong
   count and unknown word rejections.
7. Recovery and recovery box public keys, the commitment, the recover message
   and its signature, a sealed snapshot with a fixed ephemeral key, and a
   phrase checked against the right and a wrong recovery public key (§7.5).
8. Argon2id PHC strings for fixed passwords and salts, including a non-NFC
   password and its NFC form hashing alike.

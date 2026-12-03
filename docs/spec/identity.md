# Identity Specification, Version 1

**Status:** Draft. It becomes stable when protocol v1 is frozen (Phase 8).
**Reference implementations:** [`crates/identity`](../../crates/identity)
(Rust) and [`packages/identity`](../../packages/identity) (TypeScript).
**Test vectors:** [`test-vectors/identity-v1.json`](test-vectors/identity-v1.json)
and, for devices and recovery (§10 to §16),
[`test-vectors/identity-devices-v1.json`](test-vectors/identity-devices-v1.json).

PartyCast has no global user accounts. Each device holds a secret, a **master
seed**, and proves membership of a server by signing with a key derived from
that seed for that server alone. A server is identified by its own key pair,
which clients pin from the invitation link.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Primitives

| Primitive      | Definition                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------- |
| Signatures     | Ed25519 (RFC 8032). Verifiers MUST reject non-canonical point encodings (y ≥ p), small-order keys and S ≥ L.     |
| Hash           | SHA-256                                                                                                          |
| Key derivation | HKDF-SHA256 (RFC 5869)                                                                                           |
| `b64u(x)`      | Unpadded base64url (RFC 4648 §5). Decoders MUST reject padding, other alphabets and non-canonical trailing bits. |
| `b32l(x)`      | RFC 4648 base32 with the lowercase alphabet `abcdefghijklmnopqrstuvwxyz234567`, unpadded                         |

## 2. Wire encodings

| Value              | Encoding                                        | Example length |
| ------------------ | ----------------------------------------------- | -------------- |
| Public key         | `ed25519:` + `b64u(32 raw bytes)`               | 51 characters  |
| Signature          | `b64u(64 bytes)`                                | 86 characters  |
| Server fingerprint | `pc1-` + `b32l(SHA-256(raw public key)[0..20])` | 36 characters  |
| Nonce              | `b64u(32 random bytes)`                         | 43 characters  |
| Origin             | `scheme "://" host [":" port]`                  | varies         |

A fingerprint is lowercase only. An implementation MUST reject uppercase or
mixed-case fingerprints rather than normalize them, so that every comparison is
byte equality.

An origin is the server's web origin, written in exactly one way:

- **Scheme:** `https`, or `http` only when the host is a loopback host
  (`localhost`, an IPv4 address in `127.0.0.0/8`, or `[::1]`).
- **Host:** one of
  - a DNS name in lowercase ASCII (punycode for international names): labels
    of 1–63 letters, digits and hyphens, not starting or ending with a hyphen,
    at most 253 characters, with a last label that is neither all digits nor
    starts with `0x`;
  - an IPv4 address as four decimal octets from 0 to 255 without leading zeros;
  - the IPv6 loopback address `[::1]`. Other IPv6 literals are not accepted.
- **Port:** decimal digits without a sign or leading zeros, from 1 to 65535,
  present only when it differs from the scheme's default (443 or 80).
- No user information, path, query, fragment or trailing slash.

Implementations MUST reject any other form rather than normalize it.

## 3. Server identity

On first start, a server generates a 32-byte Ed25519 seed from the operating
system's secure random number generator. It stores the seed in a file
readable only by the server's user. The server's public key and fingerprint
appear in the discovery document (see [`discovery.md`](discovery.md)) and in
every invitation link.

Replacing the server key changes the fingerprint. That invalidates every
pinned invitation and every member's derived key, so hosts MUST back up the
key with the data directory.

## 4. Device master seed

A client installation generates one 32-byte master seed from a secure random
source. The seed:

- MUST be stored encrypted at rest using the operating system's credential
  protection (DPAPI, Keychain or libsecret), and only in the client process
  that performs signing (the Electron main process).
- MUST NOT be sent to any server or to the renderer process.
- Is not backed up. A person's other devices hold seeds of their own (§11),
  and a recovery phrase (§14) is a separate key, not a copy of the seed.

## 5. Member key derivation

For each server, the client derives a member signing key:

```text
member_seed = HKDF-SHA256(
    IKM  = master_seed,                   # 32 bytes
    salt = "partycast/v1/member-key",     # ASCII
    info = server_fingerprint,            # UTF-8, e.g. "pc1-kzdv…"
    L    = 32
)
member_key = Ed25519 key with seed member_seed
```

Because the fingerprint is the HKDF `info`, two servers never receive the same
member public key and cannot correlate one person across communities.

## 6. Authentication messages

Both messages are UTF-8 text with fields separated by a single line feed
(`0x0A`), with no trailing newline. `server_nonce` and `client_nonce` are nonces
as defined in §2, exactly as transmitted. `issued_at` is a base-10 integer of
Unix seconds from 0 to 2^53 − 1, with no leading zeros, sign or spaces.

```text
member message = "partycast-auth-v1"         LF origin LF fingerprint
                 LF server_nonce LF client_nonce LF issued_at
server message = "partycast-server-proof-v1" LF origin LF fingerprint
                 LF server_nonce LF client_nonce LF issued_at
```

- The **fingerprint** binds a signature to one server key, so a member
  signature cannot be replayed against another server.
- The **origin** binds it to the host the client is talking to. A malicious
  host that relays a real server's discovery document and challenge gets a
  member signature for its own origin, which the real server rejects.
- The **client nonce** makes every server proof fresh, so a recorded proof is
  useless to anyone who does not hold the server key.
- The distinct first lines keep the two message types from being confused with
  each other.

## 7. Handshake

The HTTP endpoints are specified in [`joining.md`](joining.md). The
cryptographic exchange is:

1. The client takes the **origin** from the invitation link (or, for a server
   already joined, from what it stored when joining). It sends every handshake
   request to that origin, MUST NOT follow redirects, and MUST NOT take the
   origin from any response.
2. The client fetches the discovery document and checks that
   `server.fingerprint` equals the pinned fingerprint and that `server.key`
   hashes to it.
3. The client generates a fresh `client_nonce` and requests a challenge with
   it. The server returns `server_nonce`, `issued_at` and a signature over the
   **server message**, built with its own configured origin, and stores
   `server_nonce` with the `client_nonce` and `issued_at` it used. The client
   verifies the signature with the pinned key and its origin before sending
   anything else.
4. The client sends its member public key, `server_nonce` and a signature over
   the **member message**.
5. The server looks up `server_nonce`, marks it used whether or not the attempt
   succeeds, and checks that it is younger than the challenge lifetime
   (RECOMMENDED: 60 seconds). It rebuilds the member message from its own
   configured origin and the stored values, never from values the client
   sends again, verifies the signature, and issues an opaque session token.

A server MUST treat every verification failure identically, so that responses
do not reveal which check failed.

## 8. Security considerations

- The handshake relies on TLS to the server's origin. The origin binding stops
  relays through a _different_ origin; it cannot stop a party that already
  terminates TLS for the server's own origin, such as a compromised
  certificate or a reverse proxy the host chose to trust.
- The pinned fingerprint and the client nonce let a client detect an impostor
  that controls the origin but not the server key, for example after a domain
  takeover: it cannot produce a fresh server proof.
- `http` origins are limited to loopback hosts, where no network attacker can
  sit between client and server.

## 9. Test vectors

`test-vectors/identity-v1.json` is generated by
`cargo run -p partycast-identity --example identity_vectors` from fixed,
synthetic seeds, and `test-vectors/identity-devices-v1.json`, for §10 to §16,
by `cargo run -p partycast-identity --example identity_devices_vectors` from
the same seeds and server. HPKE ciphertexts in it use an ephemeral key derived
with `DeriveKeyPair(ikmE)` from the `ikmE` it states. Only test code may fix
the ephemeral key: the reference implementations do so in their tests and
vector generator, never in the library. `test-vectors/hpke-rfc9180-a2.json`
copies RFC 9180's own vector for the suite of §10. Every implementation MUST
reproduce each value exactly; Ed25519 signatures are deterministic, so
signatures are reproducible too. The first file also lists origins to accept
and reject, and an `invalid` section of keys and signatures every
implementation MUST reject, each with the rule it breaks. The second file
likewise lists codes, links, proofs, step-ups and phrases to reject, each with
its reason, and for phrases the error (§14.1). CI runs
`mise run vectors:check` so that the files and the reference implementation
cannot drift apart.

## 10. Devices and recovery: primitives

Sections 10 to 16 let one person use several devices on a server and recover
their memberships after losing every device. They are additive: nothing in §1
to §9 changes, and every value in `identity-v1.json` stays valid. Decisions:
[ADR 0029](../adr/0029-linked-devices-are-separate-keys-on-each-server.md)
(model), [0031](../adr/0031-the-device-list-and-revocation.md) (revocation),
[0030](../adr/0030-pairing-through-a-joined-server.md) (pairing),
[0032](../adr/0032-linked-devices-keep-each-other-up-to-date.md) (sibling
messages), [0033](../adr/0033-the-recovery-phrase.md) (phrase) and
[0034](../adr/0034-admin-recovery-links.md) (recovery links).

| Primitive         | Definition                                                                                                                                                                                                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Key agreement     | X25519 (RFC 7748). A private key is 32 bytes, clamped as RFC 7748 §5 specifies when it is used; a public key is written `b64u(32 bytes)`. Implementations MUST reject an all-zero shared secret (RFC 7748 §6.1).                                                                                                                      |
| AEAD              | ChaCha20-Poly1305 (RFC 8439): 32-byte key, 12-byte nonce, 16-byte tag appended to the ciphertext                                                                                                                                                                                                                                      |
| Hybrid encryption | HPKE (RFC 9180), base mode, single-shot, suite DHKEM(X25519, HKDF-SHA256) `0x0020`, HKDF-SHA256 `0x0001`, ChaCha20-Poly1305 `0x0003`. A **sealed** payload is `enc ‖ ct`, 32 bytes of `enc` then the ciphertext and tag.                                                                                                              |
| `c32(x)`          | Crockford base32, alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, unpadded, written in uppercase. A decoder removes every `-` and U+0020 space, reads ASCII lowercase as uppercase, `I` and `L` as `1` and `O` as `0`, and rejects any other symbol, a length that is not that of the expected bytes, and unused bits that are not zero. |
| Phrase encoding   | BIP-39 entropy encoding with its English word list, 128-bit entropy only (§14.1)                                                                                                                                                                                                                                                      |
| `HKDF(ikm, s, i)` | HKDF-SHA256 with input key material `ikm`, the ASCII salt `s`, the UTF-8 info `i`, and 32 bytes of output. `""` is the empty string.                                                                                                                                                                                                  |
| `msg(a, b, …)`    | The UTF-8 lines `a`, `b`, … joined with `LF` (`0x0A`), with no trailing `LF`, as the messages of §6 are built                                                                                                                                                                                                                         |

Integers inside messages (`issued_at`, key ids) are written in base 10 with no
leading zeros, sign or spaces, and range from 0 to 2^53 − 1, as in §6.

## 11. Device keys

A device keeps one master seed (§4) and derives from it, besides its member
keys (§5):

| Key                 | Derivation                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------- |
| Sibling signing key | Ed25519 with seed `HKDF(master_seed, "partycast/v1/sibling-sign", "")`                    |
| Sibling box key     | X25519 with private key `HKDF(master_seed, "partycast/v1/sibling-box", "")`               |
| Device id           | `b64u(SHA-256(msg("partycast-device-id-v1", sibling_signing_key))[0..16])`, 22 characters |

`sibling_signing_key` is the sibling signing public key in its wire form,
`ed25519:` + `b64u`. A device's sibling keys and device id are known only to
the same person's other devices. They are the same on every server, so a
device MUST NOT send them to a server outside a sealed payload: a server that
saw them could link the person's memberships across servers.

Servers know a device by its member key on that server, and number those keys:
the **key id** is the server's own integer id of a member key, also called
`Device.id`.

## 12. Step-up proofs

Some requests that change a member's devices or recovery phrase carry a fresh
signature by the session's own member key. The client requests a challenge
(joining §2) and signs, with the member key of the session:

```text
step-up message = msg("partycast-step-up-v1", origin, fingerprint,
                      server_nonce, client_nonce, issued_at, action, subject)
```

The first six lines are those of the member message (§6), with
`partycast-step-up-v1` as the first line. `action` and `subject` are:

| `action`           | `subject`                                                        |
| ------------------ | ---------------------------------------------------------------- |
| `deviceInvitation` | The empty string, so the message ends with `LF` after the action |
| `revokeDevice`     | The key id of the device revoked                                 |
| `renameDevice`     | The key id, `LF`, and the new label as sent                      |
| `recovery`         | The new commitment (§14.3), or `-` to remove the phrase          |
| `approveRecovery`  | The pending commitment being approved                            |

A label MUST NOT contain `LF`: an implementation MUST refuse to build a
`renameDevice` message whose label contains one, so the message always has
exactly nine lines. Other limits on labels belong to the endpoint that takes
them.

The request carries the signature in a header:

```text
PartyCast-Proof: <server_nonce> <signature>
```

The value is exactly the nonce (§2), one space (`0x20`) and the signature
(§2), with nothing before, between or after them; anything else is malformed.
The server takes the challenge (single use, as in §7 step 5), rebuilds the
message from its own origin and fingerprint, the values it stored with the
challenge, the route's action and the request's subject, and verifies it with
the session's key. Every failure is the same `401 authentication_failed`.

## 13. Device invitations and recovery links

A **device invitation** is made by a member to enroll another of their own
devices; a **recovery link** is made by an admin or the host to give a member
back their membership. Both carry a **code**:

- The code is `b32l` of 16 bytes from a secure random source: 26 characters,
  whose last character carries 3 bits of the code and 2 bits that are zero.
- Codes are case-insensitive, as invitation codes are (joining §1). A code is
  well-formed when its ASCII lowercase form is the canonical `b32l` encoding of
  16 bytes; implementations lowercase it and reject any other text.
- Servers store only `SHA-256` of the code's 26 lowercase ASCII characters,
  the same hash they store for invitation codes, and look a code up after
  lowercasing it.

Device invitations are never shown as links. A recovery link has two forms,
under the rules of joining §1 with the path `/r/` for `/i/`:

```text
<origin>/r/<code>#<fingerprint>
partycast://<host>[:<port>]/r/<code>#<fingerprint>
https://amigos.example.com/r/ucq2fi5euwtkpkfjvkv2zlnov4#pc1-kzdvvj2umnduyauf35o36k6kw462mujv
```

- In the web form, `origin` is an origin as defined in §2.
- In the app form, the origin is `http://` + `host[:port]` when the host is a
  loopback host (§2), and `https://` + `host[:port]` otherwise. An `https`
  origin on a loopback host therefore has no app form.
- A link is accepted only when it is already in exactly one of these forms with
  a valid origin, a well-formed code and a valid fingerprint. Nothing is
  normalized except the case of the code: a link with an uppercase host, a
  default port, user information, a query, any other path, a second `#`, or any
  surrounding white space is rejected. Every link this accepts names the
  origin a WHATWG URL parser computes for it, as joining §1 requires.

## 14. Recovery phrase

### 14.1 Encoding

`E` is 16 bytes from a secure random source. Following BIP-39, the 4 high bits
of the first byte of `SHA-256(E)` are appended to the 128 bits of `E`; the 132
bits are split into twelve 11-bit big-endian integers; each indexes the BIP-39
English word list (2048 words, SHA-256 of the list as published, one word and
an `LF` per line:
`2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda`). The words
are joined with one space (`0x20`). Only the encoding is BIP-39: keys come from
§14.2, never from BIP-39's PBKDF2 seed.

A decoder reads typed text as follows, and MUST reject it with the first of
these errors that applies:

1. Lowercase the ASCII letters `A` to `Z`, and nothing else.
2. Split on runs of Unicode `White_Space` characters (U+0009 to U+000D, U+0020,
   U+0085, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F
   and U+3000), ignoring them at either end. **`wrongCount`** unless there are
   exactly twelve words.
3. Each word names the list word it equals, or else, when it has four letters
   or more, the one list word it is a prefix of. The first four letters of
   every word in the English list are unique, so a word names at most one.
   **`unknownWord`** if a word names none.
4. **`badChecksum`** if the last 4 bits differ from the 4 high bits of
   `SHA-256` of the first 128.

### 14.2 Keys

```text
recovery key      = Ed25519 with seed HKDF(E, "partycast/v1/recovery-sign", "")
recovery box key  = X25519 with private key HKDF(E, "partycast/v1/recovery-box", "")
```

Devices keep only the two public keys, never `E`, the phrase or the private
keys.

### 14.3 Commitment

```text
commitment = b64u(SHA-256(msg("partycast-recovery-commitment-v1",
                               fingerprint, recovery_key)))
```

`recovery_key` is the recovery public key in its wire form, `ed25519:` +
`b64u`; the commitment is 43 characters. It differs per server, so without the
recovery key servers cannot tell that two commitments belong to one person.

### 14.4 Recovering

The client requests a challenge (joining §2) and signs, for the same challenge,
two messages: with the recovery key,

```text
recover message = msg("partycast-recover-v1", origin, fingerprint,
                      server_nonce, client_nonce, issued_at, device_key)
```

where `device_key` is the new device's member key for this server in its wire
form, and with that member key the member message of §6. The server checks
both, and finds the member whose commitment matches the recovery key and its
own fingerprint.

### 14.5 Checking a phrase

A device checks typed words by decoding them (§14.1), deriving the recovery
key (§14.2) and comparing its public key, byte for byte, with the one the
device keeps. It MUST NOT contact a server to do so, and MUST erase `E` and the
private key afterwards. A check has three outcomes besides the decoding errors
of §14.1: the words **match**, they **do not match**, or the device keeps no
recovery public key and so **cannot tell**. A device in the last case MUST say
so rather than report a mismatch, and need not decode the words at all.

### 14.6 Snapshot

Each device keeps, on every server, a **recovery snapshot** of the person's
servers, sealed to the recovery box key:

```text
plaintext = UTF-8 JSON { "v": 1, "writtenAt": seconds,
                         "servers": [{ "origin", "fingerprint", "key", "name" }] },
            followed by spaces (0x20) up to the next multiple of 4096 bytes
sealed    = HPKE.SealBase(pkR = recovery box key,
                          info = msg("partycast-recovery-snapshot-v1", fingerprint),
                          aad = "", pt = plaintext)
wire      = b64u(sealed)
```

`fingerprint` is that of the server the snapshot is stored on. A JSON text whose
length is already a multiple of 4096 gets no padding. A sealed snapshot is at
most 64 KiB (65536 bytes) decoded, so its padded plaintext is at most 61440
bytes; a device MUST NOT write a larger one, and a reader MUST reject one
without opening it. A reader also rejects a snapshot whose `v` is not `1`. The
snapshot is not signed: forging one needs the recovery box public key, which
only the person's devices hold, but a server could replay an older one, which
loses only newer servers.

## 15. Pairing

A new device (the **guest**, `G`) is linked by one of the person's devices
(the **host**, `A`) through a server both can reach, the **relay**, which
forwards bytes between them (joining describes its endpoints).

### 15.1 Codes

The host opens a **slot** on the relay: `c32` of 5 random bytes, 8 characters.

```text
short code = slot[0..4] "-" slot[4..8] "@" host [":" port]
app link   = "partycast://" host [":" port] "/link/" slot "#" fingerprint
1T0R-7K9M@amigos.example.com
partycast://amigos.example.com/link/1T0R7K9M#pc1-kzdvvj2umnduyauf35o36k6kw462mujv
```

- The relay's origin is that of `host[:port]` as for a recovery app link
  (§13): `http` for a loopback host, `https` otherwise; a code or link whose
  origin is not valid under §2 MUST be rejected. An `https` origin on a loopback
  host has neither form.
- A **short code** is typed by people. Its slot is decoded as `c32`, so case,
  `I`, `L`, `O`, `-` and spaces do not matter, and its host is read after ASCII
  lowercasing. The guest takes the relay's fingerprint from discovery; the
  comparison of §15.2, not the relay's identity, authenticates the other device.
- An **app link** is accepted only in exactly the form above, with the slot as
  8 canonical uppercase characters and a valid fingerprint, which the guest
  pins as for an invitation.

### 15.2 Handshake

The devices exchange these messages through the relay, in order. `a` and `g`
are fresh X25519 key pairs and `nA` and `nG` fresh 32-byte nonces, all from a
secure random source, for this pairing only. Keys and nonces are written
`b64u`.

1. G → A: `{"t":"commit","commit":b64u(SHA-256(msg("partycast-pair-commit-v1", b64u(G_pub), b64u(nG))))}`
2. A → G: `{"t":"offer","key":b64u(A_pub),"nonce":b64u(nA)}`
3. G → A: `{"t":"reveal","key":b64u(G_pub),"nonce":b64u(nG)}`. A MUST recompute
   the commitment and end the pairing if it differs.

Then both compute:

```text
T      = SHA-256(msg("partycast-pair-v1", slot, relay_origin,
                     b64u(A_pub), b64u(G_pub), b64u(nA), b64u(nG)))
shared = X25519(own private key, peer public key)
okm    = HKDF-SHA256(IKM = shared, salt = T, info = "partycast-pair-keys-v1", L = 68)
k_AG   = okm[0..32]    # host to guest
k_GA   = okm[32..64]   # guest to host
code   = uint32_be(okm[64..68]) mod 1000000, as six digits with leading zeros
```

`slot` is the 8 canonical characters and `relay_origin` the relay's origin.
`salt` here is the 32 raw bytes of `T`. An all-zero `shared` ends the pairing.
Both devices show `code` as two groups of three digits ("048 213"), and each
asks its person whether the other screen shows the same digits. A "no", a
timeout of 2 minutes or any failure ends the pairing on both sides.

### 15.3 Encrypted messages

After the person confirms, every message is

```text
ChaCha20-Poly1305(key, nonce = 0x00000000 ‖ uint64_be(counter), aad = T, plaintext)
```

with `k_GA` from the guest and `k_AG` from the host, and a counter per
direction that starts at 0 and grows by one with each message, so no nonce is
used twice under one key. A plaintext is UTF-8 JSON of at most 192 KiB
(196608 bytes). The guest sends its first message, `{"t":"confirmed",…}`, once
its person confirms; the host sends nothing encrypted until its person
confirms and it has opened that message. Any message that fails to open, or
opens to more than 192 KiB, ends the pairing.

### 15.4 Linking messages

The handshake messages of §15.2 and the plaintexts of §15.3 are UTF-8 JSON
objects. A handshake message is at most 1 KiB, and its `key`, `nonce` and
`commit` are `b64u` of 32 bytes. Every encrypted message carries `"v": 1`, the
version of these messages, and a `t` naming it. A device ends the pairing on a
message it cannot read: one that is not an object, has another `v` or an
unknown `t`, lacks a field or has a malformed one, or comes out of the order
below. Fields a message does not define are ignored. In order:

1. G → A: `{"t":"confirmed","v":1,"device":Device}`, the guest's own `Device`.
2. A → G: `{"t":"bundle","v":1,…}`, below.
3. A → G: `{"t":"picture","v":1,"data":b64u(bytes)}`, zero or more, each of
   at most 128 KiB of bytes, until their bytes add up to `profile.picture`;
   the guest concatenates them into the default picture.
4. G → A: for each server of the bundle with an `invitation`, in any order,
   `{"t":"enrolled","v":1,"fingerprint","keyId"}` once the guest signed in
   with it (joining §5), `keyId` being the guest's `Device.id` there, or
   `{"t":"failed","v":1,"fingerprint","error"}`. `error` is an error code of
   joining §3, `unreachable`, `unsupported` (the server lists no `devices`
   feature) or `pinConflict` (the guest pins another fingerprint for the
   origin); a host reads any other as `unexpected`.
5. G → A: `{"t":"done","v":1}`, after which the guest leaves.

`Device` is `{ "deviceId", "label", "signKey", "boxKey" }`: the device id,
sibling signing key (`ed25519:…`) and sibling box key (`b64u`) of §11, and the
device's name under the nickname rules of joining §2, at most 32 characters,
or `null`. `deviceId` MUST be the device id of `signKey`, and a device MUST
NOT be the receiver itself.

The bundle's fields:

- `from`: the host's `Device`, with `keys`, a map of server fingerprint to the
  host's key id there.
- `devices`: the host's other siblings, at most 64, each a `Device` with
  `linkedBy` (a device id or `null`), `linkedAt` (Unix seconds) and `keys` as
  in `from`.
- `servers`: at most 500 `{ origin, fingerprint, key, name, invitation? }`,
  with `origin` valid under §2, `key` a key whose fingerprint is `fingerprint`,
  each origin and fingerprint listed once, and `invitation` a code of §13.
- `recovery`: absent, or `{ "key": "ed25519:…", "boxKey": b64u(32) }`, the
  recovery phrase's public keys (§14).
- `profile`: `{ "nickname", "custom", "picture"? }`: the default nickname or
  `null`; `custom`, a map of server fingerprint to the profile fields
  (`nickname`, `picture`) that server keeps its own; `picture`, the size in
  bytes, at most 1 MiB, of the default picture that follows.
- `settings`: an object, the app's settings without keys and without what
  belongs to the computer (audio and video devices, window, imported fonts).

A server has no `invitation` when the host could not make one there: it was
unreachable or lacks the `devices` feature. A key id in `keys` is a
non-negative integer; an entry whose fingerprint names no server of the bundle
is ignored. The guest pins each server it signs in to with the bundle's
fingerprint, trusting it as it trusts the host. It applies `settings` as
untrusted input: what it does not recognize, or what fails its checks, is left
as it was. The host sends nothing but the bundle and the picture, and the
guest sends nothing but its reports, so a host learns of a server the guest
could not join from `failed`, not by its absence.

## 16. Sibling messages

A **sibling message** is posted on a server from one of a person's devices to
another, and only those two can read it:

```text
payload = UTF-8 JSON { "v": 1, "id": b64u(16 random bytes), "server": fingerprint,
                       "from": device id, "to": device id, "sentAt": seconds,
                       "type": …, "body": … }
signed  = UTF-8 JSON { "payload": b64u(payload),
                       "signature": b64u(Ed25519(sender's sibling signing key,
                                         msg("partycast-sibling-v1", b64u(payload)))) }
sealed  = HPKE.SealBase(pkR = recipient's sibling box key,
                        info = msg("partycast-sibling-v1", fingerprint),
                        aad = "", pt = signed)
wire    = b64u(sealed), at most 64 KiB decoded
```

`fingerprint` is that of the server the message is posted on. The signature
covers the payload's exact bytes, so a recipient verifies it before parsing
the payload, and any JSON serialization is valid; the test vectors use the
compact serialization in the order shown. A recipient opens the message with
its sibling box key and drops it silently, checking in this order, unless:

1. it opens, `signed` and `payload` are JSON of the shape above, `v` is `1`,
   `id` is `b64u` of 16 bytes and `sentAt` an integer from 0 to 2^53 − 1;
2. `from` is a device in its directory, and the signature verifies with that
   device's sibling signing key;
3. `server` is the fingerprint of the server it read the message from;
4. `to` is its own device id;
5. it has not seen `id` in the last 30 days.

A device revoked from the recipient's directory, by the person on this device
or by a `deviceRevoked` it accepted, fails check 2 from then on. A recipient
also drops a message whose `sentAt` is more than 30 days before its own clock,
or more than a day after it: an id it no longer remembers is then never one it
could accept. It records `id` once checks 1 to 5 pass, before it acts, and
deletes the message from the server whether it acted, dropped it or could not
open it (chat.md §13), so nothing waits there forever.

### 16.1 Message types

`type` names what happened on the sender, and `body` is a JSON object that
describes it. A recipient ignores a message with a `type` it does not know, or
whose `body` lacks a field or has a malformed one, and ignores fields a body
does not define, so later versions can add types and fields. A server is named
by its fingerprint; a recipient ignores a message about a server it has not
joined unless the type says otherwise. Key ids are those of §11, labels and
nicknames those of joining §2, `Device` that of §15.4.

| `type`          | `body`                                                                       |
| --------------- | ---------------------------------------------------------------------------- |
| `serverJoined`  | `{ origin, fingerprint, key, name, invitation, expiresAt, keyId? }`          |
| `serverLeft`    | `{ fingerprint }`                                                            |
| `deviceKey`     | `{ fingerprint, keyId }`                                                     |
| `deviceLinked`  | `{ device }`: a `Device` with `linkedBy`, `linkedAt` and `keys`, as in §15.4 |
| `deviceRenamed` | `{ deviceId, label }`, `label` a string or `null`                            |
| `deviceRevoked` | `{ deviceId, revokedAt }`                                                    |
| `profile`       | `{ nickname, picture? }`, `nickname` a string or `null`                      |
| `picturePart`   | `{ digest, size, offset, data }`                                             |
| `recovery`      | `{ recovery, proof? }`: `{ key, boxKey }` as the bundle's, or `null`         |

- **`serverJoined`**: the sender joined the server `origin`, with the key
  `key` whose fingerprint is `fingerprint`, and made there a device invitation
  (§13) `invitation` for the recipient, which expires at `expiresAt` (Unix
  seconds). `keyId` is the sender's key id there, when it knows it. The
  recipient pins `fingerprint` for `origin`, trusting it as it trusts the
  sender, and signs in with `enroll` and its own label (joining §5), as a
  linking guest does. Already a member there, it answers with `deviceKey`.
  An invitation it cannot redeem now (the server cannot be reached, its key
  there is another membership's, it pins another fingerprint for the origin,
  or the server lacks `devices`) it keeps, without writing the code where
  anyone but this device can read it, until it expires.
- **`serverLeft`**: the sender left the server. The recipient forgets the
  sender's key id there and may show it; it does not leave.
- **`deviceKey`**: `keyId` is the sender's key id on the server.
- **`deviceLinked`**: the sender linked `device`; `keys` maps a server
  fingerprint to that device's key id there. The recipient adds it to its
  directory, unless it is the recipient itself, or a device it holds as
  revoked at or after `linkedAt`.
- **`deviceRenamed`**: the device `deviceId`, the recipient included, is now
  called `label`. A recipient applies the newest it received by `sentAt`.
- **`deviceRevoked`**: the person revoked `deviceId` at `revokedAt` (Unix
  seconds). The recipient stops accepting messages from it and sealing to it,
  unless it holds that device as linked after `revokedAt`. A recipient that is
  `deviceId` checks with each server, as if its connection closed with `4009`.
- **`profile`**: the person's default nickname, `null` for none, and default
  picture: absent for unchanged, `null` for none, or `{ digest, size }`, the
  lowercase hexadecimal SHA-256 of a picture of `size` bytes, at most 1 MiB.
  The recipient applies them as untrusted input under its own profile rules,
  and applies none older, by `sentAt`, than one it applied.
- **`picturePart`**: the bytes `data` (`b64u`, 1 to 24 KiB) at `offset`, a
  multiple of 24 KiB, of the picture `digest` of `size` bytes. A recipient
  that has every byte of a picture, and whose SHA-256 is `digest`, applies it
  as `profile` says.
- **`recovery`**: the recovery phrase's public keys (§14.2) changed, or the
  phrase was removed (`null`). `proof`, when present, is `b64u` of the
  Ed25519 signature, by the recovery key the sender trusted before the
  change, of

  ```text
  recovery change = msg("partycast-recovery-change-v1", current_key,
                        new_key, new_box_key)
  ```

  where `current_key` is that recovery key in its wire form, and `new_key`
  and `new_box_key` are the new keys in their wire forms, each `-` for a
  removal. Only a device that holds the old phrase can make one: a device
  replacing the phrase with the old one typed in, or one that just recovered
  with it. The recipient applies the change under §16.2.

A device sends a message to each sibling it has not revoked, on every server
where both have a key id, with the same `id` on each, so it arrives through
whichever the recipient reaches first.

### 16.2 Trusting recovery keys

A device commits the recovery key it trusts on servers it joins later and
seals snapshots to the recovery box key it trusts (§14.6), without the phrase.
A stolen, unlocked device could therefore send its siblings keys of an
attacker's phrase, which would then be committed at once on every server the
person joins afterwards. A device MUST trust recovery keys under these rules:

1. Keys a device derives itself from a phrase (made, typed to replace the
   phrase, or used to recover) are trusted at once, as are the bundle's
   `recovery` on the device it links (§15.4), and `null` when the person
   removes the phrase on this device.
2. A `recovery` message whose `proof` verifies with the recovery key this
   device trusts is applied at once. A message whose keys are the ones it
   trusts changes nothing.
3. Any other `recovery` message is a **pending change**: the device keeps
   trusting what it trusted, keeps committing and sealing to it (or to
   nothing), and tells the person. It keeps one pending change, with the
   sender's device id, the `sentAt` and the time it arrived; a message with a
   newer `sentAt` replaces it, and an older one is ignored.
4. A pending change is applied when the person confirms it on this device, or
   once it has waited seven days since it arrived, unless the sender was
   revoked (§16.1, `deviceRevoked`, or the person on this device) before the
   seven days ended. It is dropped when the sender is revoked before that,
   when the person declines it, or when another change is applied.
5. A device MUST keep its pending change across restarts, and MUST NOT approve
   a pending first phrase on a server (chat.md §14) for keys it does not
   trust, except at the moment the person confirms that change.

Seven days match the wait of the servers (ADR 0033): within them the person
can revoke the stolen device, which drops its change on every sibling.

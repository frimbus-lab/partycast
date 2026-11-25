# Identity Specification, Version 1

**Status:** Draft. It becomes stable when protocol v1 is frozen (Phase 8).
**Reference implementations:** [`crates/identity`](../../crates/identity)
(Rust) and [`packages/identity`](../../packages/identity) (TypeScript).
**Test vectors:** [`test-vectors/identity-v1.json`](test-vectors/identity-v1.json).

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
- MAY be backed up as a recovery phrase (a later specification).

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
synthetic seeds. Every implementation MUST reproduce each value exactly;
Ed25519 signatures are deterministic, so signatures are reproducible too. It
also lists origins to accept and reject, and an `invalid` section of keys and
signatures every implementation MUST reject, each with the rule it breaks. CI
runs `mise run vectors:check` so that the file and the reference implementation
cannot drift apart.

# 30. Pairing through a joined server

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

Linking ([ADR 0029](0029-linked-devices-are-separate-keys-on-each-server.md))
moves device invitations, the list of servers and the settings from a device
that is a member (the _host_ device) to a new one (the _guest_). The roadmap
asks for a QR code and a short code. The two devices are often not on the
same network, and there is no central rendezvous service (Principle 4). The
new device knows nothing yet: no server, no key, no fingerprint.

Desktop computers rarely have a camera that scans codes, so the typed code is
the common path today; a phone client later will scan.

## Decision

- **The host device displays, the guest types or scans.** Only the host knows
  a server, so it chooses one of its servers that announces the `pairing`
  feature as the relay and opens a slot there. It shows:
  - a QR code of the app link
    `partycast://amigos.example.com/link/K7QM4XRT#pc1-…`;
  - the same as a short code, `K7QM-4XRT@amigos.example.com`: 40 random
    bits written as eight characters of Crockford base32, then the relay's
    host. The person types the community's own address, which they know.
- **The relay is a dumb mailbox.** `POST /api/v1/pairing` opens a slot for
  10 minutes for a signed-in member; a WebSocket at
  `/api/v1/pairing/{slot}` joins one host and one guest and forwards opaque
  frames between them, at most 2 MiB in all. A slot admits one guest and
  closes when either side leaves. Guests are rate-limited per address, so
  40 bits cannot be searched. The relay sees sizes and timing, never content.
- **The devices authenticate each other by comparing six digits.** They run
  an X25519 key exchange in which the guest first commits to its key and
  nonce with a hash, then the host reveals its own, then the guest reveals.
  Both derive the session keys and a six-digit comparison code from the
  transcript, and show it. The person confirms on each device, in a native
  dialog from the main process, that the digits match. Because each side is
  committed before it sees the other's values, a relay or network attacker
  in the middle matches the digits with probability 10⁻⁶ per attempt, and
  every failed attempt is visible. This is the numeric comparison of
  Bluetooth Secure Simple Pairing and the short authentication string of
  ZRTP (RFC 6189), built from X25519 (RFC 7748), SHA-256, HKDF-SHA256 and
  ChaCha20-Poly1305 (RFC 8439).
- **The pairing code carries no secret.** Anyone who sees it can only
  occupy the slot, which the comparison step exposes. The QR code also
  carries no key: one protocol serves the QR code, the typed code and a
  link pasted from a chat.
- **What crosses the channel:** from guest to host, the new device's label
  and sibling keys (ADR 0032); from host to guest, the bundle: each server's
  origin, fingerprint, key, name and device invitation, the other linked
  devices, the recovery phrase's public keys if one exists (ADR 0033), the
  default profile and picture, and the settings export of ADR 0011. Then the
  guest reports each server it joined, so the host shows progress.
- **Same-network pairing without a server** (mDNS and a local listener) is
  not built: it opens a listening socket in the main process, a new hole in
  ADR 0008's baseline, for a case the relay already covers.

## Alternatives considered

- **A password-authenticated key exchange** (SPAKE2, RFC 9382; CPace) with a
  short secret inside the code. It needs no comparison step, but neither
  Node.js nor the RustCrypto crates the project uses offer an RFC 9382
  implementation, and CPace is not yet an RFC. A short secret used as a
  plain key instead would fall to an offline search by the relay, which may
  be a hostile server the person joined.
- **The new device displays and the old one types.** The new device has no
  server to listen on, so this needs a local network listener.
- **A long secret in the QR code, no comparison.** Sound for a scanned code,
  but the typed code cannot carry 128 bits, and two protocols cost more to
  review than one tap.

## Consequences

- Linking needs one reachable server that announces `pairing`.
- The person compares six digits and confirms on both devices. Skipping the
  comparison is not offered.
- The commit-then-reveal construction is standard, but its composition here
  is new to this project and needs the Phase 8 external review.

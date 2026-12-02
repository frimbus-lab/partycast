# 32. Linked devices keep each other up to date

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

Linking copies a snapshot
([ADR 0029](0029-linked-devices-are-separate-keys-on-each-server.md)). After
it, the person joins a server on the laptop, leaves one on the desktop,
revokes a device, or changes their default picture; the other devices should
follow. A server unreachable at linking time still needs its device
invitation delivered. There is no central service to carry any of this, but
after linking the devices share every server they both joined, and each of
those can carry small messages between keys of the same member.

A server must not learn from these messages which other servers the person
is on. And because a hostile server controls what it delivers and which keys
it says a member has, the devices must authenticate each other with keys the
server never sees.

## Decision

- **Sibling keys.** Each device derives, from its own master seed, an Ed25519
  signing key and an X25519 key that are the same on every server: its
  _sibling keys_. They are exchanged only inside the pairing channel and
  inside sealed messages, never sent to a server in the clear, so they do not
  link the person across servers. Each device keeps a directory of its
  siblings: device id, label, sibling keys, and its key id on each server.
- **Sibling messages.** A member's key may post a sealed message for another
  of that member's keys on the same server (`POST /me/inbox`). The payload is
  JSON, signed with the sender's sibling signing key and sealed with HPKE
  (RFC 9180, base mode, X25519, HKDF-SHA256, ChaCha20-Poly1305) to the
  recipient's sibling X25519 key, with the server's fingerprint bound into
  the HPKE `info`. The recipient accepts a message only if the signature is
  from a sibling in its directory, the payload names this server and this
  recipient, and its id is new.
- **Delivery.** The server keeps a message for its recipient key for 30
  days, at most 200 per key and 64 KiB each, sends it as an `inbox` realtime
  event to that key's connections, and deletes it when the recipient
  acknowledges it or the key is revoked.
- **What they carry:** a server joined (with a device invitation for each
  sibling) or left; a device's key on a server; a device linked, renamed or
  revoked; the default profile; and recovery phrase changes. A device posts
  each message on every server it shares with the recipient, so it arrives
  through whichever is reachable first; recipients ignore duplicates.
- **Joining later.** When a device joins a server, it creates one device
  invitation there per sibling and sends each in a `serverJoined` message.
  The sibling redeems it the next time it is online, without the first
  device being online again. The settings of ADR 0011 that are about this
  computer (devices, window, fonts) are not synchronized.

## Alternatives considered

- **Signed grants instead of invitations.** The first device signs a grant
  naming the new device's key on each server. That works offline, but the
  first device cannot compute a sibling's key for a server it just joined,
  so joining later would need a round trip between the two devices.
- **Server-published box keys.** Simpler, but a hostile server could
  substitute its own key, read which other servers a person joined, and
  redeem the device invitations inside.
- **No synchronization in Phase 5.** The person links again to catch up.
  It costs two pull requests less, and devices drift apart silently.

## Consequences

- Devices converge whenever they share at least one reachable server.
- A server learns how many messages a member's devices exchange, their sizes
  and timing, and nothing of their content.
- A revoked device can still read messages sealed to it before it was
  revoked; siblings stop sealing to it once they know.

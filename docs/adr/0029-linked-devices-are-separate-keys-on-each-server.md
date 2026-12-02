# 29. Linked devices are separate keys on each server

- **Status:** Accepted
- **Date:** 2026-12-02
- **Extends:** [ADR 0003](0003-key-pair-identity.md), which left linked
  devices and recovery to Phase 5 and fixed the member key derivation. This
  ADR keeps that derivation unchanged.

## Context

Phase 5 asks that a second device become the same person on every server the
first device joined, "in one action", and that each device can later be
listed and revoked, by its owner and by moderators. A person exists only as
a device's master seed (ADR 0003): each server sees one Ed25519 member key,
derived from that seed with the server's fingerprint, and no server can
correlate one person across communities. There is no central service to
hold an account or to introduce one device to another (Principle 4).

The server already expects this. `member_keys` maps many public keys to one
member ("one per linked device or recovery phrase", data.md §2), sessions
belong to a key, and deleting a key ends its sessions. Nothing yet adds a
second key to a member.

Three models were considered:

1. **One shared seed.** The first device sends its master seed to the new
   one. Both derive the same member key everywhere, servers change nothing,
   and a later join on one device is already a membership of the other.
   But servers cannot tell devices apart, so there is no device list and no
   per-device revocation, and moderators cannot revoke a device. Revoking a
   lost laptop means rotating the identity on every server while the thief
   holds the same secret and can race the owner. Every future client, a
   browser one included, would hold the secret to every membership.
2. **Per-device keys certified by a root key.** A root identity key, kept
   per server for unlinkability, signs each device's key. Either every
   device holds the root, which is the shared seed again, or only one
   device does, and that device becomes a single point of failure that the
   others must reach before they can join anything.
3. **Per-device keys, enrolled on each server.** Each device keeps its own
   master seed and derives its own key per server exactly as today. A
   device that is already a member asks each server for a single-use,
   member-bound code, and the new device redeems it with its own key, which
   the server adds to the same member.

## Decision

Model 3.

- **Each device keeps its own seed.** The derivation of identity §5 does
  not change, so a device's key on a server is the same before and after
  this change, and no existing member is migrated.
- **Device invitations.** A member, signed in on a server, may ask it for a
  _device invitation_: a 128-bit code, bound to that member, usable once,
  valid for 30 days at most, stored only as a hash. A key that signs in
  with the code joins that member: same id, nickname, role and history. The
  server records which key created the code, how the new key arrived and
  an optional label the person chose ("Laptop").
- **Linking is one action.** The device that is already a member creates a
  device invitation on every server it can reach and sends them, with its
  list of servers and its settings, to the new device over the pairing
  channel of [ADR 0030](0030-pairing-through-a-joined-server.md). The new
  device redeems each one. A server that is unreachable at that moment gets
  its invitation later, through the servers the two devices now share
  ([ADR 0032](0032-linked-devices-keep-each-other-up-to-date.md)).
- **What a server learns:** that the member has another key, when it was
  added and by which of their keys, its label, and when it was last used.
  It learns nothing that links the member to other servers: each device's
  keys still differ per server, and everything devices tell each other is
  sealed end to end.
- **Sensitive actions need the key, not just a session.** Creating a device
  invitation, revoking a device and changing the recovery phrase carry a
  fresh signature by the session's member key (a _step-up proof_, identity
  specification). The Electron main process signs it only after the person
  confirms in a native dialog, so a compromised renderer that holds a
  session token (ADR 0008) cannot enroll a device of its own.
- **A key belongs to one member.** A device whose key is already a separate
  member of a server (someone who joined twice from two computers before
  linking existed) cannot be linked there: the server answers
  `409 key_in_use`, and the client offers to leave that other membership
  first. Merging two members is out of scope.
- **Servers that predate this** announce no `devices` feature in discovery.
  The client says that the server needs an update before this device can
  use it, and never falls back to copying a seed.

The wire formats join [`spec/identity.md`](../spec/identity.md) and the other
specifications as each part is built.

## Consequences

- No derivation changes and no existing vector changes: the identity
  additions are additive within protocol v1 (ADR 0004).
- Revocation is per device and per server
  ([ADR 0031](0031-the-device-list-and-revocation.md)), and moderators can
  revoke one device of a member without removing the member.
- A device joined to a server after linking is not automatically a member
  of it on the others; that needs the device messages of ADR 0032. Without
  them, the person links again to catch up.
- Each server stores a few rows per device, and a person's device count is
  visible to each server's database.
- A stolen, unlocked device can link a device of the thief's. Revoking the
  stolen one shows the devices it linked and offers to revoke them too.

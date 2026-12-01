# 31. The device list and revocation

- **Status:** Proposed
- **Date:** 2026-12-01
- **Amends:** [ADR 0022](0022-kicking-banning-and-leaving.md), whose bans
  name "every key they signed in with": a ban also names the member's
  revoked keys.

## Context

With several keys per member
([ADR 0029](0029-linked-devices-are-separate-keys-on-each-server.md)), people
need to see their devices and remove one that was lost, sold or stolen, and
the roadmap lists "device revocation" under moderation. Revocation is per
server, and some of a person's servers will be unreachable when they act.

## Decision

### What the person sees and does

- **User Settings → Devices** lists the person's linked devices, merged from
  every server: each device's label, when it was linked and by which device,
  when it was last active, and, per server, whether its key is enrolled,
  revoked, or the server has not yet been told.
- They can rename a device (the label is sent to each server), link a new
  one, and revoke one. Revoking asks in a native dialog, signs a step-up
  proof for each server, and lists the devices the revoked one linked, with
  an offer to revoke them too.
- Revoking the device in use is "Sign out this device": the client forgets
  the servers on it. A member's last device cannot be revoked
  (`409 last_device`); leaving is the way out.
- Any device of a member may revoke any other of their devices. A thief with
  an unlocked device can therefore revoke the owner's devices; the recovery
  phrase, which no device holds, outranks every device and settles the race
  ([ADR 0033](0033-the-recovery-phrase.md)).

### What a moderator does

- Moderators and above may list a member's devices and revoke any of them,
  under the rank rules of kicking (chat.md §1), from the member's profile in
  Server settings → Members. Revoking every device of a member signs them
  out everywhere on that server without removing them, for example when a
  member reports a stolen laptop or an account posts spam; the member comes
  back with their phrase or an admin recovery link
  ([ADR 0034](0034-admin-recovery-links.md)).

### What revocation does on a server

- The key's row moves from `member_keys` to `revoked_keys`, in one
  transaction with its sessions, its pending sibling messages and any pending
  recovery change it made. The audit log records `deviceRevoked`.
- The key's realtime connections close with a new code, `4009` ("this device
  was signed out of this server; do not reconnect"), after a
  `devicesUpdated` event to the member's other connections.
- If the member is in voice, the server removes their LiveKit participant,
  because a participant is a member, not a device. A device that still holds
  a session rejoins. The server remembers which key each voice token was
  issued to, and its webhook removes a participant whose token's key is no
  longer enrolled, so an unused token (10 minutes at most) is useless.
- A revoked key signing in gets `403 device_revoked`, not `not_a_member`,
  so the client can say what happened. A device invitation of the same
  member re-enrolls it (a laptop that was found again); an ordinary
  invitation makes it a new member, like anyone else.
- Bans include the member's revoked keys.

### When some servers are unreachable

- The revoking device keeps a persistent queue of the revocations it could
  not deliver and retries them with backoff. It also tells the other linked
  devices (ADR 0032), so whichever reaches a server first delivers it.
- The device list shows each pending server by name: "Revoked on 4 of 5
  servers. Os Amigos is unreachable; the laptop can still use it until it
  comes back."

## What a revoked device keeps

Offline, it keeps its seed, the settings and anything it had already
displayed or cached. On every server that has processed the revocation, it
can do nothing: its sessions are deleted at once, its realtime connections
close within 30 seconds (the ping that checks sessions), its voice connection
is removed, and its unused voice token is refused. On a server that has not
yet processed it, it remains a full member until it does.

## Consequences

- Revocation is honest about its reach: the list names what is pending.
- `member_keys` gains a stable integer id, so it is rebuilt (migration 0010);
  sessions keep referring to the public key.
- A legitimate device in voice is disconnected when another of the member's
  devices is revoked, and rejoins. Revocation is rare enough for that.
- Clients that predate 4009 treat it as a network failure, reconnect, and are
  refused with `401`; they then show that they are signed out.

# 22. Kicking, banning and leaving

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Until now a member, once joined, stayed a member: nobody could remove them,
and they could not leave except by forgetting the server on their own
device, which left their membership on the server. The owner asked for kick
and ban: kicking removes a member, who may come back only with a new
invitation; banning also keeps their identity from joining again with any
invitation until the ban is lifted. They also asked for a way to leave.

Identity is a per-server key derived from the device (ADR 0003), so a ban
can name keys. A person with a new device has a new key; ADR 0003 already
accepts that ban evasion is cheap where invitations are easy to get.

## Decision

- **Removing deletes the member.** A kicked, banned or departing member's
  row is deleted, with their keys, sessions, reactions, mentions and read
  states. Their messages stay, without an author, as the schema already
  allowed. The member's picture, and pictures they uploaded that nothing
  shows, are deleted (ADR 0013). Joining again makes a new member with a new
  id; member ids are never reused (`members` uses `AUTOINCREMENT`).
- **Bans name keys.** Banning records the member's id, nickname and role and
  every key they signed in with. A banned key is refused with
  `403 banned`, whether it signs in or joins with an invitation. Lifting a
  ban frees its keys.
- **Who may act:** moderators and above may kick and ban members ranked
  below them, and list and lift bans on members who were ranked below them.
  So moderators act on members, admins also on moderators, and owners also
  on admins. Nobody acts on their own rank or above, so an owner cannot
  remove another owner; that stays the host's to do.
- **Leaving:** `DELETE /me` removes the signed-in member the same way. The
  last owner cannot leave.
- **At once:** removal ends every session in the same transaction. The
  server announces `memberRemoved` to everyone and then closes the removed
  member's realtime connections with `4005` (kicked), `4006` (banned) or
  `4007` (left). Their LiveKit participant is disconnected
  (`RemoveParticipant`) and they leave voice, which everyone hears as
  `voiceLeft`. A LiveKit token they still hold is useless: the webhook that
  reports them joining finds no member and removes them.
- Every kick, ban, departure and lifted ban is in the audit log, with the
  nickname the member had.

## Consequences

- Clients drop a removed member from the member list and their reactions
  from the messages they show, and show their messages as a former
  member's. Clients from 0.1.0 ignore `memberRemoved` and keep showing the
  member until they next load the list; the server enforces the removal
  either way.
- A removed member's client stops reconnecting and says why. A 0.1.0 client
  reconnects, is refused, and shows that it is no longer a member.
- Removing a member cannot be undone: a kicked or unbanned person joins
  again as a new member, with the role of the invitation they use.

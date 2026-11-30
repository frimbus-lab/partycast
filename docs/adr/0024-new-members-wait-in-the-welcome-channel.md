# 24. New members wait in the welcome channel

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Invitations are the only way in (ADR 0003), but a link travels: once it is
shared, anyone who has it joins with the role it grants and sees every
channel at once. After testing 0.1.0, the owner asked for a gate: someone who
just joined should see only a welcome channel, where they can talk, and
moderators approve them before they see the rest. New servers should start
with that channel, and existing ones should get it.

Within protocol v1, changes are additive (ADR 0004), and clients of 0.1.0
will keep talking to upgraded servers. They read a role they do not know as
`member`, and ignore frames and close codes they do not know.

## Decision

### The welcome channel

- The server profile names a welcome channel, a text channel, or none.
  Migration 8 creates a `welcome` text channel at the top of every server,
  new or existing, and designates it; other channels move down one place.
  Channels have no language, so the name is `welcome` everywhere.
- It is an ordinary channel: admins rename, move or delete it like any other.
  Admins choose another text channel, or none, with `PATCH /server`
  (`welcomeChannelId`). Deleting it leaves none.

### The `newMember` role

- `newMember` ranks below `member`. Someone who joins with a `newMember`
  invitation has it until a moderator, admin or owner approves them by
  making them a member (`PATCH /members/{id}` with `member`); moderators may
  make no other role change.
- A new member sees only the welcome channel: they read, write, react and
  mark it read. They see no other channel, no voice channels or voice
  states, and get no voice tokens: they hold none of the voice permissions
  (joining, speaking, camera, screen sharing, watching); LiveKit reporting them in a room, with a
  token from before they became a new member, removes them. They may not
  invite. They see the member
  list and presence, which messages in the welcome channel need to show their
  authors, and change their own profile or leave.
- The server enforces this on every request and on the realtime stream:
  requests about a channel or message they cannot see are `not_found`; the
  channel list and read states leave those channels out; realtime events
  about other channels and about voice never reach their connections, live
  or replayed; their `ready` lists no voice states. Without a welcome
  channel they see no channel at all, and clients show that they are waiting
  for approval.
- When what a member may see changes (approval, being made a new member, or
  a new welcome channel for new members), their realtime connections close
  with `4008` after the event that changed it, and the server will not
  resume their stream from before that event: the client reconnects into a
  stream that does not resume, and refetches what it shows. A member made a
  new member also leaves voice.
- A member made a new member no longer vouches for anyone: the unexpired
  invitations they made are revoked in the same transaction, each recorded
  as the revocation of whoever demoted them, as kicking and banning do
  (ADR 0022).

### Invitations

- Creating an invitation for a member offers "Needs approval", on by
  default: it creates a `newMember` invitation. Turning it off creates a
  `member` invitation. Only moderators and above may turn it off, since they
  could approve the people anyway; a member's invitations always need
  approval.
- A member who asks the server for a `member` invitation gets a `newMember`
  one instead, so clients that predate approval stay within the rule.
- Existing members keep their roles. Invitations already created keep
  theirs, so a `member` invitation made before the upgrade still lets people
  in as members. The upgrade notes tell admins to revoke and recreate them
  for approval.

### Clients of 0.1.0

- A 0.1.0 client reads `newMember` as `member`. A new member on such a client
  sees what the server sends, the welcome channel alone, and a composer
  there, which is what a new member may use; it shows no voice channels, as
  it is sent none. On approval its connection closes with an unknown code,
  it reconnects, cannot resume, and refetches every channel.
- A 0.1.0 client cannot create approval invitations on purpose: its member
  invitations need approval when a member creates them, and not when a
  moderator or above does. Its admins approve new members by giving them the
  `member` role in Server settings, where the new role shows as unknown.
- The server never relies on the client for any of this.
- Clients offer approval only on servers that answer `GET /server`, which
  arrived in the same release as the role, so a new client does not ask an
  older server, which answers `404`, for a role it does not know. Until the
  answer arrives, or while it fails and the client retries, the client
  assumes approval, so an invitation never skips it by accident.

## Consequences

- A shared link no longer opens every channel. Communities that want the
  old behaviour turn approval off when inviting, or choose no welcome
  channel and approve quickly.
- Every request about a channel reads the member's role and the welcome
  channel; at community scale that is two indexed lookups.
- Approval and every other change of what a member sees cost them one
  reconnection and a refetch, which is rare.
- A role between `newMember` and `member` or per-channel permissions, if they
  come, replace the single welcome channel with a general rule.

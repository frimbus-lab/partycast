# 20. Who is watching, over LiveKit data messages

- **Status:** Accepted
- **Date:** 2026-11-29
- **Amends:** the `canPublishData: false` grant of [`spec/voice.md`](../spec/voice.md) §2

## Context

A member sharing a screen wants to know whether anyone watches it
([ADR 0018](0018-the-voice-view-and-watching-several-streams.md) left this
out, issue #15). Watching is the viewer's own choice, made in their client:
they subscribe to the share's tracks in LiveKit, and nothing told the server
or the sharer. Voice tokens granted `canPublishData: false`, so clients
could not send each other anything either.

An earlier prototype sent the sharer reliable LiveKit data messages, each
holding the viewer's whole set of shares watched, only to the sharers
concerned. The alternative was a new realtime frame through the server,
which would add protocol surface and server state for something only the
two clients care about.

## Decision

- Voice tokens, and the grants reconciliation sends, allow publishing data
  (`canPublishData`) to the roles that may watch, which today is every
  role in voice.
- Viewers send `watch-state` messages on the topic `partycast.audience.v1`,
  reliably, to each sharer whose answer changed, saying only whether they
  watch that sharer's share; they answer a `sync-request` only from a member
  sharing a screen, once a second at most. A sharer asks everyone when its
  share starts and after its connection starts over, keeps each viewer's
  latest answer, and forgets a participant who leaves
  ([`spec/voice.md`](../spec/voice.md) §7).
- Only the sharer is shown who watches: a count and names in the voice
  panel while sharing, and "Nobody is watching yet" when nobody does.
  Viewers never learn who else watches.
- It is advisory. A modified client can say what it likes about itself.

## Consequences

- Any member in voice can send data messages to others in the room, and
  LiveKit forwards them peer to peer through the SFU: they bypass the
  server's rate limits, which only see the realtime connection and the API.
  The client bounds what a flood costs: it ignores every topic but its own,
  payloads over 1 KiB and messages without the spec's shape, redraws only
  when who watches changes, and answers each sharer's `sync-request` once a
  second at most, and only while that member shares a screen.
- A viewer's message names only the sharer it is sent to, so asking reveals
  nothing about who watches anyone else.
- The server keeps no record of who watched what.

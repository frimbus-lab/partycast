# Realtime

**Status:** Draft, frozen with protocol v1.
**Types:** [`crates/protocol/src/realtime.rs`](../../crates/protocol/src/realtime.rs),
generated into [`packages/protocol`](../../packages/protocol).
**Endpoints:** [`openapi.json`](openapi.json), generated from the server.

A client keeps one WebSocket per server at `/api/v1/realtime` (`wss://` for
`https` origins). The server pushes every change described in
[`chat.md`](chat.md) as it happens, plus presence and typing. HTTP remains
the way to read state and to make changes.

## 1. Frames

Every frame is a JSON text message with a `type`. Both sides MUST ignore
frame types and fields they do not know, except that the first client frame
MUST be `hello`.

**Client to server:**

| `type`   | Fields                 | Meaning                                                                            |
| -------- | ---------------------- | ---------------------------------------------------------------------------------- |
| `hello`  | `token`, `resume`?     | MUST be the first frame, within 10 seconds of connecting                           |
| `typing` | `channelId`            | The member is typing; the server relays at most one every 3 seconds per connection |
| `status` | `status`               | This connection's status, `online` or `idle` (§4)                                  |
| `voice`  | `selfMute`, `selfDeaf` | The member's voice switches ([`voice.md`](voice.md) §3)                            |
| `ping`   | `nonce`                | Asks for a `pong` with the same `nonce` (§5)                                       |

**Server to client:** `ready` first, then events. Every event carries `seq`.
`pong` is not an event: it carries no `seq` and is never replayed.

| `type`                             | Fields                                                               |
| ---------------------------------- | -------------------------------------------------------------------- |
| `ready`                            | `member`, `online`, `presences`, `cursor`, `resumed`, `voice`        |
| `messageCreated`, `messageUpdated` | `message`                                                            |
| `messageDeleted`                   | `channelId`, `messageId`                                             |
| `channelCreated`, `channelUpdated` | `channel`                                                            |
| `channelDeleted`                   | `channelId`                                                          |
| `memberJoined`, `memberUpdated`    | `member`; `memberUpdated` follows a role or profile change           |
| `memberRemoved`                    | `memberId`: kicked, banned or left ([`chat.md`](chat.md) §9)         |
| `serverUpdated`                    | `server`, the whole `ServerProfile` ([`chat.md`](chat.md) §8)        |
| `presence`                         | `memberId`, `online`, `status`                                       |
| `typing`                           | `channelId`, `memberId`                                              |
| `readStateUpdated`                 | `readState`, sent only to its member                                 |
| `voiceJoined`, `voiceUpdated`      | `voiceState` ([`voice.md`](voice.md) §3)                             |
| `voiceLeft`                        | `memberId`, `channelId`                                              |
| `devicesUpdated`                   | `devices`, sent only to its member ([`chat.md`](chat.md) §11)        |
| `recoveryUpdated`                  | `recovery`, sent only to its member ([`chat.md`](chat.md) §14)       |
| `inbox`                            | `message`, sent only to the recipient key ([`chat.md`](chat.md) §13) |
| `pong`                             | `nonce`, the answer to a `ping` (§5)                                 |

`messageUpdated` carries the whole message after an edit, a reaction
change or a removed attachment ([`chat.md`](chat.md) §10). Uploads are not
announced: a file reaches other members with the message that takes it.
`devicesUpdated` follows any change to the member's devices, a key enrolled,
renamed or revoked, and lists them all; on each connection, `current` marks that
connection's own key. `recoveryUpdated` follows any change to the member's
recovery phrase, asked for, approved, cancelled, removed, or made by a
recovery, and carries the whole `Recovery`; on each connection,
`pending.approvable` says whether that connection's own key may approve it.
`inbox` carries a sibling message,
`{ id, fromKey, sealed, createdAt }`, to the connections signed in with the
key it was posted for, and to no other connection of the member; it is
numbered like every event but never replayed, so after every `ready`,
resumed or not, a client lists its inbox over HTTP. `ready.voice` lists everyone in a voice channel; it is absent from
servers without voice.

## 2. Resuming

A **cursor** `{ epoch, seq }` names a position in the server's event stream.
`seq` increases with every event; gaps are normal. `epoch` changes whenever
the server restarts, and `seq` starts again with it. `ready.cursor` is the
newest event before the connection; a client keeps a cursor with the newest
`seq` it has processed and, after reconnecting, sends it as `resume`.

- If the epoch matches and the server still holds every event since then,
  `ready.resumed` is true and the missed events follow, in order, before any
  new ones. Typing indicators are not replayed.
- Otherwise `resumed` is false: the client refetches what it displays over
  HTTP and continues from `ready.cursor`.

The server holds at least the last 4096 events. Events are numbered in the
order their changes were committed, so the newest event about an object
always describes its current state.

## 3. Closing

Too many connection attempts from one address are refused before the
upgrade with HTTP `429 rate_limited` and `Retry-After`.

| Code | Meaning                                                               |
| ---- | --------------------------------------------------------------------- |
| 4001 | The token is invalid or expired, or the session ended. Sign in again. |
| 4002 | The client fell too far behind. Reconnect with your cursor to resume. |
| 4003 | The first frame was not a valid `hello`, or a frame was invalid.      |
| 4004 | The member already has 8 connections open.                            |
| 4005 | The member was kicked. Do not reconnect; joining needs an invitation. |
| 4006 | The member was banned. Do not reconnect.                              |
| 4007 | The member left, possibly from another device. Do not reconnect.      |
| 4008 | What the member may see changed. Reconnect; the stream starts over.   |
| 4009 | This device's key was revoked from its member. Do not reconnect.      |

4005 to 4007 follow a `memberRemoved` event for the member, on the same
connection. 4008 follows the event that changed what the member may see
(chat.md §1): a `memberUpdated` that approves them or makes them a new member,
or, for a new member, a `serverUpdated` with another welcome channel. The
server does not resume a stream from before that event, so the client
refetches. 4009 follows a `devicesUpdated` that no longer lists the
connection's key; the member's other connections receive the same event and
stay open. A client that predates 4009 treats it as a network failure,
reconnects, is closed with 4001 because the key's sessions ended, and is
refused with `device_revoked` when it signs in again (joining §2): either way
it ends up signed out. A recovery link that signs out the member's other
devices (joining §5) sends one `devicesUpdated` listing only the new key,
then closes every connection of the member with 4009.

A new member's connection carries only events about the welcome channel and
events about no channel (members, presence, the server); never voice events,
and `ready` lists no `voice`. Their `typing` frames for other channels are
ignored.

The server pings every 30 seconds and checks the session at the same time,
so signing out or revocation closes connections within 30 seconds; a
connection whose session ended because its key was revoked closes with
4009, any other with 4001. It drops
a client it has not heard from, not even a pong, for 75 seconds (noticed at
the next ping, so within 105), or that stops reading for 10. When the server shuts down it closes connections with 1001. Any other
closure is a network failure: clients reconnect with backoff and resume.

## 4. Presence

A member's status is `online`, `idle` or `offline`, an open enum: clients
show a status they do not know as `online`, and servers ignore one they do
not know.

- Each connection has a status. It starts `online`; a `status` frame
  changes it to `online` or `idle` (clients send `idle` when the person is
  away). Servers ignore other values.
- A member's status is the most active of their connections': `online`
  beats `idle`, and a member without connections is `offline`.
- When a member's status changes, the server sends `presence` with the new
  `status`. `online` is false only for `offline`, so clients that read only
  `online` keep showing idle members as online.
- `ready.online` lists the members with at least one connection, and
  `ready.presences` gives the status of each, as `{ memberId, status }`.
- A connection's status changes apply at most once every 2 seconds. A
  `status` frame that comes sooner waits for the rest of that interval and
  replaces any frame already waiting, so the latest always applies.

`status` and `presences` are absent from servers that predate them; clients
then treat every member in `online` as `online`.

## 5. Round trips

A client MAY send `ping` with a `nonce`, an integer from 0 to 4294967295 of
its choosing, at most once per second. The server answers each with `pong`
carrying the same `nonce`, after every frame it queued for the connection
before reading the `ping`, so a client that pings right after `ready` knows,
once the `pong` arrives, that every replayed event has arrived too.

Clients use it to measure round-trip time and to notice a dead connection
sooner than the server's own heartbeat would. A server that predates `pong`
ignores `ping` (§1); a client therefore treats a missing `pong` as a dead
connection only once the server has answered one, on that connection or an
earlier one.

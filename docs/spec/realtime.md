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

| `type`   | Fields             | Meaning                                                                            |
| -------- | ------------------ | ---------------------------------------------------------------------------------- |
| `hello`  | `token`, `resume`? | MUST be the first frame, within 10 seconds of connecting                           |
| `typing` | `channelId`        | The member is typing; the server relays at most one every 3 seconds per connection |

**Server to client:** `ready` first, then events. Every event carries `seq`.

| `type`                             | Fields                                  |
| ---------------------------------- | --------------------------------------- |
| `ready`                            | `member`, `online`, `cursor`, `resumed` |
| `messageCreated`, `messageUpdated` | `message`                               |
| `messageDeleted`                   | `channelId`, `messageId`                |
| `channelCreated`, `channelUpdated` | `channel`                               |
| `channelDeleted`                   | `channelId`                             |
| `memberJoined`, `memberUpdated`    | `member`                                |
| `presence`                         | `memberId`, `online`                    |
| `typing`                           | `channelId`, `memberId`                 |
| `readStateUpdated`                 | `readState`, sent only to its member    |

`messageUpdated` carries the whole message after an edit or a reaction
change. `online` in `ready` lists members with at least one connection.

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

The server pings every 30 seconds and checks the session at the same time,
so signing out or revocation closes connections within 30 seconds. It drops
a client it has not heard from, not even a pong, for 75 seconds (noticed at
the next ping, so within 105), or that stops reading for 10. When the server shuts down it closes connections with 1001. Any other
closure is a network failure: clients reconnect with backoff and resume.

# Members, Channels and Messages

**Status:** Draft, frozen with protocol v1.
**Types:** [`crates/protocol/src/chat.rs`](../../crates/protocol/src/chat.rs)
and [`community.rs`](../../crates/protocol/src/community.rs), generated into
[`packages/protocol`](../../packages/protocol).
**Endpoints:** [`openapi.json`](openapi.json), generated from the server.

Every endpoint here is under `/api/v1` and requires a session
([`joining.md`](joining.md) §2). Errors use the body and codes of
[`joining.md`](joining.md) §3, plus the codes below. Timestamps are Unix
seconds; ids are positive integers below 2^53, and larger numbers are a
`bad_request`. Roles and channel kinds a server does not know are a
`bad_request`. The key words MUST, MUST NOT, SHOULD and MAY are used as in
RFC 2119.

## 1. Roles

Roles rank owner > admin > moderator > member. A role may do everything the
roles below it may.

| Action                                      | Lowest role | Limit                                              |
| ------------------------------------------- | ----------- | -------------------------------------------------- |
| Read and send messages, react, mark read    | member      |                                                    |
| Create invitations                          | member      | For `member`, or for a role below one's own        |
| Edit a message                              | member      | Only one's own                                     |
| Delete a message                            | member      | One's own; moderators delete anyone's              |
| Create, rename, reorder and delete channels | admin       |                                                    |
| List and revoke invitations                 | admin       |                                                    |
| Read the audit log                          | admin       |                                                    |
| Change a member's role                      | admin       | The current and new role must rank below one's own |

An additional owner can only be made from the host's command line
(`partycast-server invite create --role owner`).

## 2. Endpoints

| Endpoint                                  | Body → response                                   |
| ----------------------------------------- | ------------------------------------------------- |
| `GET /members`                            | → `Member[]`                                      |
| `PATCH /members/{id}`                     | `UpdateMember` → `Member`                         |
| `GET /invitations`                        | → usable `Invitation[]`, newest first             |
| `POST /invitations`                       | `CreateInvitation` → `201 CreatedInvitation`      |
| `DELETE /invitations/{id}`                | → `204`                                           |
| `GET /channels`                           | → `Channel[]` in display order                    |
| `POST /channels`                          | `CreateChannel` → `201 Channel`, placed last      |
| `PATCH /channels/{id}`                    | `UpdateChannel` → `Channel`                       |
| `DELETE /channels/{id}`                   | → `204`; its messages are deleted                 |
| `GET /channels/{id}/messages`             | → `Message[]`, oldest first (see §3)              |
| `POST /channels/{id}/messages`            | `SendMessage` → `201 Message`                     |
| `PATCH /messages/{id}`                    | `EditMessage` → `Message`                         |
| `DELETE /messages/{id}`                   | → `204`                                           |
| `PUT /messages/{id}/reactions/{emoji}`    | → `204`; adding one twice changes nothing         |
| `DELETE /messages/{id}/reactions/{emoji}` | → `204`                                           |
| `PUT /channels/{id}/read`                 | `MarkRead` → `204`                                |
| `GET /read-states`                        | → `ReadState[]`, one per channel                  |
| `GET /audit-log`                          | → `AuditEntry[]`, newest first; `before`, `limit` |

`{emoji}` is percent-encoded: 1 to 16 characters without whitespace or
control characters. A message holds at most 20 distinct emoji.

## 3. Messages

- **History:** `?before=<id>` returns the newest messages older than `id`
  (the newest overall without it); `?after=<id>` returns the oldest messages
  newer than `id`. `?around=<id>` returns the message `id` and the messages
  nearest to it: of the other `limit − 1`, half are older and half newer,
  the older side taking an odd one, and either side fills what the other
  cannot. Clients use it to jump to a replied-to message. It is `not_found`
  unless `id` is a message in this channel. A request uses at most one of
  `before`, `after` and `around`. `limit` is 1 to 100, default 50. Pages are
  oldest first.
- **Ids** increase with every message on the server and are never reused, so
  they work as cursors.
- **Content** is plain text, 1 to 4000 characters, not blank, with no control
  characters except tab and line feed.
- **Mentions:** `<@id>` mentions a member. The server lists in `mentions` the
  ids that belong to members when the message is sent or edited; other ids
  stay plain text.
- **Replies:** `replyTo` must name a message in the same channel when sent,
  and keeps its id even after that message is deleted. A reply sent with
  `mentionReplied: true` also mentions the replied-to message's author, if
  they are still a member and are not the sender; they are listed in
  `mentions` once and counted like any other mention. An absent
  `mentionReplied` means false.
- **Silent messages:** a message sent with `silent: true` carries
  `silent: true`; an absent `silent` means false. Clients MUST NOT raise a
  notification (sound, system notification or attention request) for a
  silent message. Its mentions still count in read state, so the mentioned
  member sees them when they next look.
- **Edits** change only the content and the mentions in it. Whether the
  message is silent, and the mention its reply added, stay as sent.
- **Read state** only moves forward, and never past the channel's newest
  message: marking an older message read changes nothing. Sending a message
  marks the channel read up to it. `mentions` counts unread messages that
  mention the member.

## 4. Audit log

Role changes, invitations created or revoked, channels created, changed or
deleted, members joining, and moderators deleting others' messages are
recorded with who acted, when, and on what. Entries are never edited.

`GET /audit-log` returns entries newest first: `limit` is 1 to 100, default
50, and `?before=<id>` continues from an entry. `targetId` is the member,
invitation, channel or message acted on. `detail` is the new role for
`roleChanged`, the invitation's role for `invitationCreated` and
`memberJoined`, the channel's name for channel actions, and the author's id
for `messageDeleted`.

## 5. Errors

| Status | `error`                | Meaning                                                                                  |
| ------ | ---------------------- | ---------------------------------------------------------------------------------------- |
| 400    | `invalid_channel_name` | Channel names follow the nickname rules of joining §2                                    |
| 400    | `invalid_message`      | The content breaks the rules in §3                                                       |
| 403    | `forbidden`            | The member's role does not allow the action                                              |
| 404    | `not_found`            | The member, channel, message or invitation is missing, or `around` is not in the channel |
| 429    | `rate_limited`         | Too many changes; retry after `Retry-After` seconds                                      |

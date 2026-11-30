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

Roles rank owner > admin > moderator > member > new member (`newMember`). A
role may do everything the roles below it may. A new member sees only the
welcome channel (§8) until a moderator approves them
([ADR 0024](../adr/0024-new-members-wait-in-the-welcome-channel.md)): channels
they cannot see, and messages in them, are `not_found` to them, and are left
out of what they list and of their realtime events.

| Action                                      | Lowest role | Limit                                              |
| ------------------------------------------- | ----------- | -------------------------------------------------- |
| Read and send messages, react, mark read    | new member  | New members: in the welcome channel only           |
| Create invitations                          | member      | For a role below one's own (see below)             |
| Approve a new member: make them `member`    | moderator   |                                                    |
| Edit a message                              | member      | Only one's own                                     |
| Delete a message                            | member      | One's own; moderators delete anyone's              |
| Create, rename, reorder and delete channels | admin       |                                                    |
| List and revoke invitations                 | admin       |                                                    |
| Read the audit log                          | admin       |                                                    |
| See the server version and updates          | admin       |                                                    |
| Change a member's role                      | admin       | The current and new role must rank below one's own |
| Kick or ban a member, list and lift bans    | moderator   | A role below one's own; owners act on anyone else  |
| Change the server's icon                    | admin       |                                                    |
| Change the welcome channel                  | admin       |                                                    |
| Join voice                                  | member      |                                                    |
| Leave the server                            | new member  | Not the last owner (`403 last_owner`)              |

Members create invitations for `newMember`, which need approval; moderators
and above may also create them for `member`, which do not. A member who asks
for a `member` invitation gets a `newMember` one.

An additional owner can only be made from the host's command line
(`partycast-server invite create --role owner`). An owner may kick or ban
another owner, never themselves, so the last owner stays.

Nicknames are unique on a server ([ADR 0021](../adr/0021-nicknames-are-unique-per-server.md)):
joining or renaming with a nickname that matches another member's is a
`409 nickname_taken`. Two nicknames match when they are equal after trimming,
NFKC, Unicode full case folding and removing the combining marks of the
blocks U+0300–U+036F, U+1AB0–U+1AFF, U+1DC0–U+1DFF and U+FE20–U+FE2F, the
zero-width joiner U+200D and the variation selectors U+FE00–U+FE0F (after
NFD, recomposing with NFC), and collapsing runs of whitespace into one
space. Members who already share a nickname keep it.

## 2. Endpoints

| Endpoint                                  | Body → response                                   |
| ----------------------------------------- | ------------------------------------------------- |
| `GET /members`                            | → `Member[]`                                      |
| `PATCH /members/{id}`                     | `UpdateMember` → `Member`                         |
| `DELETE /members/{id}`                    | → `204`; kicks the member (§9)                    |
| `GET /bans`                               | → `Ban[]`, newest first                           |
| `POST /bans`                              | `CreateBan` → `201 Ban`; bans the member (§9)     |
| `DELETE /bans/{id}`                       | → `204`; lifts the ban                            |
| `GET /server`                             | → `ServerProfile` (§8)                            |
| `PATCH /server`                           | `UpdateServerProfile` → `ServerProfile`           |
| `DELETE /server/icon`                     | → `ServerProfile`                                 |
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
| `POST /channels/{id}/voice-token`         | → `VoiceToken` ([`voice.md`](voice.md) §2)        |
| `GET /read-states`                        | → `ReadState[]`, one per channel                  |
| `GET /audit-log`                          | → `AuditEntry[]`, newest first; `before`, `limit` |
| `GET /server/version`                     | → `ServerVersion` (see §7)                        |

`{emoji}` is percent-encoded: 1 to 16 characters without whitespace or
control characters that show as an emoji: one of them has the Unicode
`Emoji_Presentation` property, or U+FE0F follows one with the `Emoji`
property. So `©` alone is text, and `©` followed by U+FE0F is an emoji;
clients add U+FE0F to a lone text-default emoji. A message holds at most 20
distinct emoji; adding a
21st is `409 reaction_limit`.
[`test-vectors/reactions-v1.json`](test-vectors/reactions-v1.json) lists
reactions with whether they are valid; the server and the desktop client
test against it.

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
- **Channels:** messages live in `text` channels. A `voice` channel holds
  none ([`voice.md`](voice.md) §1): sending to it is a `bad_request`.
- **Content** is formatted text (§6), 1 to 4000 characters, not blank, with
  no control characters except tab and line feed. Characters are Unicode
  scalar values, _blank_ means only whitespace as §6 defines it, and control
  characters are those of general category `Cc`.
  [`test-vectors/messages-v1.json`](test-vectors/messages-v1.json) lists
  contents with whether they are valid; the server and the desktop client
  test against it.
- **Mentions:** `<@id>` mentions a member (§6.2), except in code or after a
  backslash. The server lists in `mentions` the ids that belong to members
  when the message is sent or edited; other ids stay plain text.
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
deleted, members joining, leaving or changing their nickname, members kicked
or banned and bans lifted, changes to the server's profile, and moderators
deleting others' messages are recorded with who acted, when, and on what. Entries are
never edited.

`GET /audit-log` returns entries newest first: `limit` is 1 to 100, default
50, and `?before=<id>` continues from an entry. `targetId` is the member,
invitation, channel or message acted on. `detail` is the new role for
`roleChanged`, the invitation's role for `invitationCreated` and
`memberJoined`, the channel's name for channel actions, the author's id for
`messageDeleted`, the former nickname for `memberRenamed`
([`profiles.md`](profiles.md) §2), the nickname the member had for
`memberKicked`, `memberBanned` and `memberLeft`, the banned nickname for
`memberUnbanned`, whose `targetId` is the ban, and the field that changed
(`icon` or `welcomeChannel`) for `serverUpdated`. `memberLeft`'s actor is
the member who left.

`actorId` is absent when the host acted from the command line. It stays
when the actor is no longer a member, and the entry then adds
`actorNickname`, the nickname they had when they were removed. Invitations
likewise add `creatorNickname` and bans `bannedByNickname` for a creator or
moderator who is gone.

## 5. Errors

| Status | `error`                | Meaning                                                                                                |
| ------ | ---------------------- | ------------------------------------------------------------------------------------------------------ |
| 400    | `invalid_channel_name` | Channel names follow the nickname rules of joining §2                                                  |
| 400    | `invalid_message`      | The content breaks the rules in §3                                                                     |
| 403    | `forbidden`            | The member's role does not allow the action                                                            |
| 403    | `last_owner`           | The last owner tries to leave (§9)                                                                     |
| 403    | `feature_disabled`     | A voice channel is created on a server that offers no voice ([`voice.md`](voice.md) §6)                |
| 404    | `not_found`            | The member, channel, message, invitation, ban or picture is missing, or `around` is not in the channel |
| 409    | `nickname_taken`       | Another member's nickname matches (§1)                                                                 |
| 409    | `reaction_limit`       | Adding the reaction would give the message more than 20 distinct emoji                                 |
| 429    | `rate_limited`         | Too many changes; retry after `Retry-After` seconds                                                    |

## 6. Message formatting

Every client renders message content with exactly this subset of Markdown,
so a message looks the same everywhere. Anything not described here is
literal text. Clients MUST NOT interpret HTML, and MUST build what they show
from the tree below, never from markup.

The reference parser is `partycast_protocol::markdown`.
[`test-vectors/markdown-v1.json`](test-vectors/markdown-v1.json) lists inputs
with the tree each must produce; a client's parser MUST reproduce every one.
The tree's types are generated into `packages/protocol` as `MarkdownBlock`,
`MarkdownInline` and `TimeStyle`.

Terms:

- _Whitespace_ is a character with the Unicode `White_Space` property:
  U+0009–U+000D, U+0020, U+0085, U+00A0, U+1680, U+2000–U+200A, U+2028,
  U+2029, U+202F, U+205F and U+3000 (`whiteSpace` in
  [`names-v1.json`](test-vectors/names-v1.json)). Nothing else, U+FEFF
  included, is whitespace.
- A _letter or digit_ has the Unicode `Alphabetic` property or a general
  category of `N`.
- _Punctuation_ is any other character that is not whitespace.
- _ASCII punctuation_ is ``!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~``.
- _Before_ and _after_ a piece of a line mean the neighbouring characters of
  the line as written; the start and end of a line count as whitespace.

Parsing takes time linear in the length of the content.

### 6.1 Blocks

Content is split into lines at each line feed. From the top, the first of
these rules that applies at a line wins:

1. **Code block:** a line of three backticks followed by an optional
   language name (1 to 32 ASCII letters, digits or `+#._-`, with spaces or
   tabs around it), up to the next line that is three backticks followed
   only by spaces or tabs. The lines between are `code`, verbatim, joined
   with line feeds. Without a closing line, the opening line is text. The
   language name is a hint for presentation: a client MAY colour the code
   by it, and MUST show the code unchanged, plain where it does not know
   the language or does not colour it.
2. **Quote:** consecutive lines that begin with `> `, or are just `>`,
   without that prefix. Quotes do not nest, and contain no code blocks.
3. **Paragraph:** consecutive other lines, blank ones included.

The lines of a quote or paragraph are separated by `lineBreak` nodes; each
line is parsed on its own (§6.2, §6.3), so no span crosses a line break.

### 6.2 Inline

Within a line, left to right, the first rule that applies at a character
wins:

1. **Escape:** `\` followed by ASCII punctuation is that character, as
   text. Any other backslash is text.
2. **Code:** a run of backticks opens a span that ends at the next run of
   exactly as many backticks. The text between is `code`, verbatim; if it
   begins and ends with a space and is not all spaces, one space is removed
   from each end. Without a closing run, the run is text.
3. **Mention:** `<@`, 1 to 15 ASCII digits of which the first is not `0`,
   then `>`. `<@007>` and `<@0>` are text. Shown as a mention only if the id
   is in the message's `mentions`, otherwise as written.
4. **Time:** `<t:` and 1 to 12 ASCII digits of Unix seconds, optionally `:`
   and a style letter, then `>`. Shown in the reader's time zone and locale:
   `t` short time, `T` long time, `d` short date, `D` long date, `f` (the
   default) short date and time, `F` long date and time, `R` relative.
5. **Link:** `https://`, compared ASCII case-insensitively (so `httpſ://`,
   with U+017F, is text), not preceded by a letter or digit. It runs up to the next whitespace, `<`, `>` or
   bidirectional formatting character (U+061C, U+200E, U+200F,
   U+202A–U+202E, U+2066–U+2069), so reordered text cannot disguise it.
   Then, working back from its end, it loses a final character from
   `.,:;!?'"*_~|`, or a final `)` while it has more `)` than `(`, until
   neither applies. It needs at least one character after `https://`. The
   link's text is its target; no other scheme and no syntax that hides a
   target (`[text](url)`, HTML) exists.
6. **Delimiter run:** a maximal run of `*`, `_`, `~` or `|`.
7. Anything else is text.

### 6.3 Emphasis

These runs make spans; other run lengths are text:

| Run        | Span                             |
| ---------- | -------------------------------- |
| `*` or `_` | `italic`                         |
| `**`       | `bold`                           |
| `***`      | `bold` around `italic`           |
| `~~`       | `strikethrough`                  |
| `\|\|`     | `spoiler`, hidden until revealed |

A run _may open_ if the character after it is not whitespace and, when that
character is punctuation, the character before it is not a letter or digit.
It _may close_ if the character before it is not whitespace and, when that
character is punctuation, the character after it is not a letter or digit.
A `_` also may not open after a letter or digit, nor close before one.

The runs of a line are taken left to right with a stack of open runs:

1. A run that may close looks for the nearest open run of the same
   character. If the run may also open, only an open run at the top of the
   stack counts.
2. Lengths must fit: equal lengths close the open run; a `*` or `**` closes
   part of an open `***`, which stays open with the rest; a `***` closes an
   open `*` or `**` and then, with its other characters, the next open run
   of `*` as these rules allow. For a run that may also open, the
   top-of-stack restriction of rule 1 applies again at that second step.
   Otherwise the run closes nothing.
3. Closing turns the runs opened above the closed one back into text where
   they were, and wraps everything since the closed run in its span. A span
   made by closing part of a `***` is the first node inside what is left.
4. A run that closed nothing opens a span if it may open and the stack
   stays within 5 levels. An open `***` counts as 2 until part of it
   closes, then as 1; every other open run counts as 1. Otherwise the run's
   unused characters are text, where the run was.
5. At the end of the line, runs still open are text where they were.

So `***x***` is bold around italic, `**a *b***` is bold around `a` and
italic `b`, and `***a** b*` is italic around bold `a` and ` b`. Runs that
would need more choice than this stay text, as the vectors show. Adjacent
text merges into one `text` node, and no `text` node is empty.

To show any text literally, put a backslash before each ASCII punctuation
character in it (`markdown::escape`).

## 7. Server version

`GET /server/version` tells admins and owners which version the server
runs and whether a newer one is released. `current` is the server's
version, as in the discovery document's `server.softwareVersion`.
`updateCheck` says whether the server checks for releases: false when the
host turned checks off, or when the server cannot make them; `latest` is the
newest stable release its last successful check found, and `checkedAt` when
that check ran. `updateAvailable` is true when `latest` is newer than
`current` by semantic versioning. Both `latest` and `checkedAt` are absent
while checks are off or none has succeeded.

The server checks GitHub Releases
(`api.github.com/repos/frimbus-lab/partycast/releases/latest`) at start and
every 24 hours, unless the host sets `update_check = false`
(`PARTYCAST_UPDATE_CHECK=false`). The request carries only a `User-Agent` of
`partycast-server/<version>`. Drafts and pre-releases are never `latest`. A
failed check changes nothing here and never affects serving.

Clients build links to release notes and update guides themselves, from
`latest` and the project's releases, and show nothing from a server that
answers `404` (one that predates this endpoint).

## 8. Server profile

`GET /server` returns the community's own profile: `icon`, the digest of its
icon, or absent ([ADR 0023](../adr/0023-the-server-icon-is-an-avatar-blob.md));
and `welcomeChannelId`, the text channel new members land in and the only one
they see, or absent for none (§1). A new server's welcome channel is `welcome`,
at the top.
The name stays the host's to configure, in the discovery document.

Admins change the icon with `PATCH /server` and `{ "icon": <digest> }`, a
digest from `POST /avatars` ([`profiles.md`](profiles.md) §1), and remove it
with `DELETE /server/icon`. A value that is not a digest, `null` included, is
a `bad_request`; a digest of no stored picture is `not_found`. They change
the welcome channel with `{ "welcomeChannelId": <id> }`, a text channel, or
`null` for none; a missing channel is `not_found` and a voice channel a
`bad_request`. Deleting the welcome channel leaves none, and announces
`serverUpdated`. When the welcome channel changes, new members' realtime
connections close with `4008` ([`realtime.md`](realtime.md) §3). Members fetch
the icon at `GET /avatars/{digest}`. A change is recorded in the audit log as
`serverUpdated` and announced to every member as `serverUpdated` with the
whole profile ([`realtime.md`](realtime.md)); a request that changes nothing
announces nothing. An icon nothing shows any more is deleted.

## 9. Removing members

A member stops being one when they are kicked (`DELETE /members/{id}`),
banned (`POST /bans` with `{ "memberId" }`), or leave (`DELETE /me`,
[`profiles.md`](profiles.md) §2) ([ADR 0022](../adr/0022-kicking-banning-and-leaving.md)).

- The member is deleted with their keys and sessions, reactions, mentions,
  read states and pictures nothing else shows. Their messages stay, without
  `authorId`. Member ids are never reused, and the server keeps each former
  member's nickname so the audit log, invitations and bans can still name
  them (§4).
- Kicking or banning revokes the unexpired invitations the member made, each
  recorded as the moderator's `invitationRevoked`. Leaving keeps them usable.
  Making someone a new member revokes theirs the same way
  ([ADR 0024](../adr/0024-new-members-wait-in-the-welcome-channel.md)).
- Everyone receives `memberRemoved`; the member's own connections then close
  with `4005` (kicked), `4006` (banned) or `4007` (left), and their voice
  participant is disconnected, which everyone hears as `voiceLeft`. A
  connection that opens during the removal is refused or receives it.
- Clients SHOULD drop the member's reactions from the messages they show,
  and show their messages as a former member's.
- A ban records the member's id, nickname and role and bans every key they
  signed in with: those keys get `403 banned` when they sign in or join,
  until a moderator ranked above the role they had lifts the ban with
  `DELETE /bans/{id}`. A kicked member, or one whose ban was lifted, may join
  again with an invitation, as a new member.

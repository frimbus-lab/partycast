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
| List and revoke a member's devices (§11)    | moderator   | As kicking; never one's own this way               |
| List, rename and revoke one's own devices   | new member  | Not one's last device (`409 last_device`)          |
| Change the server's icon                    | admin       |                                                    |
| Change the welcome channel                  | admin       |                                                    |
| Set or remove the server password           | admin       | Joining §4                                         |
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
| `GET /me/devices`                         | → `Device[]`, oldest first (§11)                  |
| `PATCH /me/devices/{id}`                  | `UpdateDevice` → `Device`; step-up proof (§11)    |
| `DELETE /me/devices/{id}`                 | → `204`; step-up proof (§11)                      |
| `GET /members/{id}/devices`               | → `Device[]`, oldest first (§11)                  |
| `DELETE /members/{id}/devices/{device}`   | → `204` (§11)                                     |
| `GET /server`                             | → `ServerProfile` (§8)                            |
| `PATCH /server`                           | `UpdateServerProfile` → `ServerProfile`           |
| `DELETE /server/icon`                     | → `ServerProfile`                                 |
| `GET /server/access`                      | → `ServerAccess` (joining §4)                     |
| `PUT /server/password`                    | `SetServerPassword` → `204` (joining §4)          |
| `DELETE /server/password`                 | → `204` (joining §4)                              |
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
| `POST /channels/{id}/attachments`         | file → `201 Attachment`, pending (§10)            |
| `GET /attachments/{id}`                   | → the file (§10)                                  |
| `DELETE /attachments/{id}`                | → `204` (§10)                                     |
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
  no control characters except tab and line feed. A message with
  attachments (§10) may instead have empty content, and may be edited to
  it. Characters are Unicode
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
- **Edits** change only the content and the mentions in it, never the
  attachments. Whether the
  message is silent, and the mention its reply added, stay as sent.
- **Read state** only moves forward, and never past the channel's newest
  message: marking an older message read changes nothing. Sending a message
  marks the channel read up to it. `mentions` counts unread messages that
  mention the member.

## 4. Audit log

Role changes, invitations created or revoked, channels created, changed or
deleted, members joining, leaving or changing their nickname, members kicked
or banned and bans lifted, devices added or revoked, recovery links created
or revoked, members recovered, recovery phrases set, approved, replaced or
removed and changes to them asked for, changes to the server's profile,
the server password set or removed, and moderators
deleting others' messages or removing files from them are recorded with who acted, when, and on what. Entries are
never edited.

`GET /audit-log` returns entries newest first: `limit` is 1 to 100, default
50, and `?before=<id>` continues from an entry. `targetId` is the member,
invitation, channel, message or attachment acted on. `detail` is the new role for
`roleChanged`, the invitation's role for `invitationCreated` and
`memberJoined`, the channel's name for channel actions, the author's id for
`messageDeleted` and `attachmentDeleted`, the former nickname for `memberRenamed`
([`profiles.md`](profiles.md) §2), the nickname the member had for
`memberKicked`, `memberBanned` and `memberLeft`, the banned nickname for
`memberUnbanned`, whose `targetId` is the ban, and the field that changed
(`icon` or `welcomeChannel`) for `serverUpdated`, and the role the password
grants for `passwordSet`. `passwordSet` and `passwordRemoved` have no
`targetId`, and no entry ever contains the password. `deviceRevoked`'s
`targetId` is the member whose device it was and its `detail` the device's
id; its actor is the member or the moderator who revoked it, and the member
for the devices a recovery link signs out (joining §5). `deviceAdded`'s actor
and `targetId` are the member a key was enrolled for, and its `detail` how
(`device` or `recoveryLink`). `recoveryLinkCreated` and `recoveryLinkRevoked`
have the admin as actor, or none for the host, the member as `targetId`, and
the link's id as `detail`; a link revoked because a newer one was made for
the same member is recorded as revoked by the newer link's creator.
`memberRecovered`'s actor and `targetId` are the member, and its `detail` how
(`link` or `phrase`); `deviceAdded`'s `detail` is then `recoveryLink` or
`recoveryPhrase`. `recoveryChangeRequested`, `recoverySet`,
`recoveryApproved`, `recoveryReplaced` and `recoveryRemoved` (§14) have the
member as actor and `targetId`, except an admin's `recoveryRemoved`, whose
actor is the admin; `recoveryChangeRequested`'s `detail` is the change
(`set`, `replace` or `remove`), and the others have none. A change that took
effect when its wait ended is recorded at that time, with the member as
actor. No entry ever contains a key, a code or a commitment. `memberLeft`'s actor is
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
| 409    | `last_device`          | A member tries to revoke their only device (§11)                                                       |
| 409    | `inbox_full`           | 200 sibling messages already wait for the recipient key (§13)                                          |
| 403    | `approval_not_allowed` | Nothing approvable is pending, this key asked for it, or a key is younger than seven days (§14)        |
| 409    | `key_in_use`           | Another member has this recovery commitment, in effect or pending (§14)                                |
| 403    | `feature_disabled`     | A voice channel is created on a server that offers no voice ([`voice.md`](voice.md) §6)                |
| 404    | `not_found`            | The member, channel, message, invitation, ban or picture is missing, or `around` is not in the channel |
| 409    | `nickname_taken`       | Another member's nickname matches (§1)                                                                 |
| 409    | `reaction_limit`       | Adding the reaction would give the message more than 20 distinct emoji                                 |
| 400    | `invalid_attachment`   | A message names attachments it cannot take (§10)                                                       |
| 409    | `too_many_uploads`     | The member has as many unsent uploads as allowed (§10)                                                 |
| 413    | `file_too_large`       | The file is larger than the server's `maxFileSize` (§10)                                               |
| 429    | `rate_limited`         | Too many changes; retry after `Retry-After` seconds                                                    |
| 503    | `busy`                 | Too many uploads at once; retry after `Retry-After` seconds                                            |
| 507    | `storage_full`         | Attachments filled the storage the host set aside; members ask the host (§10)                          |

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

`GET /server` returns the community's own profile: `attachments`, the limits
of §10, or absent on a server without attachments; `icon`, the digest of its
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
  `DELETE /bans/{id}`. It also bans every key revoked from them (§11), so a
  device signed out of the member cannot join again either
  ([ADR 0031](../adr/0031-the-device-list-and-revocation.md)). A kicked
  member, or one whose ban was lifted, may join again with an invitation, as
  a new member.

## 10. Attachments

Files sent with messages ([ADR 0025](../adr/0025-file-attachments.md)).

- **Uploading:** `POST /channels/{id}/attachments?name=<file name>` with the
  file as the raw body, to a text channel the member sees (a voice channel
  is a `bad_request`, a channel they cannot see `not_found`). The answer is
  `201` with an `Attachment`: `id`, `name`, `mediaType`, `size`, and `width`
  and `height` for images whose header the server read. The upload is then
  **pending**. A server that offers no uploads answers `403
  feature_disabled`; `ServerProfile.attachments.maxFileSize` is then 0.
- **Limits:** a file is at most `maxFileSize` bytes (`413 file_too_large`),
  and empty files are a `bad_request`. A member may have at most twice
  `maxFilesPerMessage` pending uploads (`409 too_many_uploads`). All
  attachments together fit a quota the host sets (`507 storage_full`); a
  file whose bytes the server already stores takes no more room. Uploads
  are rate limited per member, and too many at once are `503 busy`.
- **Sending:** `SendMessage.attachments` lists up to `maxFilesPerMessage`
  ids of the sender's own pending uploads to the same channel, each once;
  the message takes them in that order. Anything else is `400
  invalid_attachment`, and the message is not sent. `Message.attachments`
  lists them; it is absent for a message without files.
- **Types:** the server ignores the request's `Content-Type` and the name's
  extension, and names the type from the bytes: `image/png`, `image/jpeg`,
  `image/gif`, `image/webp`, `audio/wav`, `application/pdf`,
  `application/zip`, `application/gzip`, `application/x-7z-compressed`,
  `video/quicktime`, `video/mp4`, `video/webm`, `video/x-matroska`,
  `audio/ogg`, `audio/flac` and `audio/mpeg` by their signatures; then
  `text/plain` for a file that is valid UTF-8 without NUL and whose first
  character, after a byte-order mark and whitespace, is not `<`; otherwise
  `application/octet-stream`. `width` and `height` are read from the header
  of the four image types and are 1 to 16384; a header that claims more,
  or none, gives no size.
- **Names** are untrusted. The server keeps the part after the last `/` or
  `\`, removes control characters, bidirectional and zero-width format
  characters (U+00AD, U+061C, U+180E, U+200B–U+200F, U+202A–U+202E,
  U+2060–U+2064, U+2066–U+206F, U+FEFF, U+FFF9–U+FFFB), replaces each of
  `<>:"|?*` with `_`, trims dots and whitespace from both ends, keeps at
  most 128 characters, prefixes `_` to a Windows device name (`CON`, `PRN`,
  `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, with or without an
  extension), and uses `file` for an empty result. Clients MUST apply the
  same rule before saving a file, and MUST show names as text.
- **Fetching:** `GET /attachments/{id}` serves the file to its uploader while
  it is pending, and afterwards to every member who sees its message's
  channel (§1); to anyone else it is `not_found`. Responses carry
  `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src
  'none'; sandbox; frame-ancestors 'none'`, the digest as `ETag`, and
  immutable private caching. `Content-Type` is the type the server found
  (`text/plain; charset=utf-8` for text); `Content-Disposition` is `inline`
  only for the four image types with a size, which are sent as their type,
  and otherwise `attachment` with the name, while an image without a size
  is sent as `application/octet-stream`. A `Range` of one `bytes=` range is
  answered with `206`, one outside the file with `416`.
- **Removing:** deleting a message deletes its attachments.
  `DELETE /attachments/{id}` removes one: the uploader's while pending, the
  author's own from their message, and a moderator's from anyone's, which is
  recorded as `attachmentDeleted` (§4). Removing the last file of a message
  with empty content deletes the message (`messageDeleted`); otherwise
  members hear `messageUpdated`.
- **Lifetime:** a pending upload nobody sends is deleted after 24 hours.
  Stored bytes no attachment uses are deleted with the last one that did.
- **Clients** SHOULD show only images they checked themselves: one of the
  four types, bounded in bytes and pixels, read from the file's own header.
  They MUST NOT open or run a downloaded file on their own.

## 11. Devices

A member signs in with one key per device
([ADR 0029](../adr/0029-linked-devices-are-separate-keys-on-each-server.md)).
The server numbers each key with a **device id** (identity §11), stable and
never reused, and lists the member's keys as devices
([ADR 0031](../adr/0031-the-device-list-and-revocation.md)). Discovery
announces this with `identity.features` listing `devices`
([`discovery.md`](discovery.md)).

`Device` is `{ id, label?, enrolledVia, addedAt, addedBy?, lastSeenAt?, current }`:

- `id`: the device id.
- `label`: the name the person gave the device, under the nickname rules
  (joining §2); absent when none was given.
- `enrolledVia`: how the key became the member's: `join`, `device` (a device
  invitation), `recoveryLink`, `recoveryPhrase`, or `unknown` for keys that
  predate devices. An open enum: clients read any other value as `unknown`.
- `addedAt`: when the key was added.
- `addedBy`: the device id of the key whose device invitation enrolled this
  one.
- `lastSeenAt`: the day of the key's last sign-in, as Unix seconds at 00:00
  UTC; absent until it signs in after the server starts recording it.
- `current`: whether this is the key of the session that asked.

The public key is never listed. Devices are listed oldest first.

### The member's own devices

- `GET /me/devices` lists the signed-in member's devices.
- `PATCH /me/devices/{id}` with `{ label }` renames one. The label follows
  the nickname rules and is stored trimmed; a label that breaks them is
  `400 bad_request`.
- `DELETE /me/devices/{id}` revokes one. Revoking the session's own key
  signs this device out. A member's only key cannot be revoked by the
  member: `409 last_device`; leaving the server is the way out.

`PATCH` and `DELETE` carry a step-up proof (identity §12) in
`PartyCast-Proof`, with the action `renameDevice` (subject: the device id,
`LF`, and the label exactly as sent, before trimming) or `revokeDevice`
(subject: the device id). The server takes the proof's challenge before it
looks at the device, so a proof works once whatever the outcome; any failure
of the proof is `401 authentication_failed`. A device id that is not one of
the member's keys is `404 not_found`.

### Moderators

`GET /members/{id}/devices` and `DELETE /members/{id}/devices/{device}` list
and revoke another member's devices under the rank rules of kicking (§1):
moderators and above, on members ranked below them, and owners on anyone
else. Nobody uses them on themselves (`403 forbidden`); members use
`/me/devices`. They need no step-up proof, and a moderator may revoke a
member's last key: the member stays, signed out everywhere on this server,
and comes back with their recovery phrase or a recovery link. `current` is
false in these lists. An unknown member, or a device that is not theirs, is
`404 not_found`.

### What revoking does

In one transaction, the key moves from the member's keys to their revoked
keys, its sessions end, the sibling messages waiting for it or sent by it are
deleted, and a pending recovery change it asked for is cancelled; the audit
log records `deviceRevoked` (§4). Then:

- The member's own connections receive `devicesUpdated` with the new list,
  and the revoked key's connections close with `4009`
  ([`realtime.md`](realtime.md) §3). A connection still open closes at its
  next session check.
- If the member is in voice, their LiveKit participant is removed, since a
  participant is a member, not a device; another of their devices rejoins
  ([`voice.md`](voice.md) §2). A voice token issued to the revoked key joins
  nobody.
- The revoked key signing in gets `403 device_revoked` (joining §2). Joining
  with an ordinary invitation makes it a new member, like any other key.
- Banning the member also bans their revoked keys (§9).

Renaming sends `devicesUpdated` to the member's own connections too, as does
enrolling a key (joining §5). A sign-in that only records `lastSeenAt` sends
nothing.

### Device invitations

`POST /me/device-invitations` with `{ expiresIn? }` makes a code that enrolls
another of the signed-in member's devices (joining §5,
[ADR 0029](../adr/0029-linked-devices-are-separate-keys-on-each-server.md)):

- It carries a step-up proof (identity §12) with the action
  `deviceInvitation` and an empty subject, checked as for `PATCH` and
  `DELETE` above. Discovery announces it with the identity feature
  `recoveryLinks`.
- `expiresIn` is in seconds, 60 to 30 days; absent, 30 days. Any other value
  is `400 bad_request`, before the proof is looked at.
- The response, `201 { id, code, expiresAt }`, is the only time the code is
  shown: the server stores its SHA-256 hash. `expiresAt` is in Unix seconds.
  The code is never shown as a link.
- The code is used once, by a key that is not another member's; the key it
  enrolls lists the device id of the key that made it as `addedBy`.
- Revoking a key also revokes the device invitations it made that were not
  used yet, so a lost device's invitations stop working with it.
- It counts against the member's limit on changes.

## 12. Recovery links

A **recovery link** gives a member who lost every device their membership
back on a new one ([ADR 0034](../adr/0034-admin-recovery-links.md)). It is a
code bound to the member (identity §13), redeemed with `enroll` (joining
§5). Discovery announces recovery links with the identity feature
`recoveryLinks`.

| Endpoint                            | Who   | Body → result                                                               |
| ----------------------------------- | ----- | --------------------------------------------------------------------------- |
| `POST /members/{id}/recovery-links` | admin | `{ expiresIn?, signOutDevices? }` → `201 { id, link, appLink?, expiresAt }` |
| `GET /recovery-links`               | admin | `[RecoveryLinkInfo]`, newest first                                          |
| `DELETE /recovery-links/{id}`       | admin | `204`                                                                       |

- **Who:** admins, for members ranked below them; owners, for anyone else,
  other owners included. Nobody makes one for themselves. Anything else is
  `403 forbidden`; an unknown member is `404 not_found`. Revoking a link
  follows the same rules for the link's member.
- `expiresIn` is in seconds, 60 to 7 days; absent, 24 hours. Any other value
  is `400 bad_request`. `signOutDevices` is absent or true by default:
  redeeming the link then revokes the member's other keys (joining §5).
- `link` is `<origin>/r/<code>#<fingerprint>` and `appLink` the
  `partycast://` form (identity §13), absent for an `https` origin on a
  loopback host. The response is the only time they are shown.
- **A link works only while its maker could make it again:** redeeming a
  link an admin or owner made is `403 invitation_invalid` (joining §5) when
  its maker is no longer a member, no longer ranks high enough, or the
  link's member has risen to the maker's rank. An admin who is demoted or
  removed keeps no way into the members they made links for. The host's
  links have no maker and are not affected.
- **A member has at most one usable link:** creating one revokes the
  member's earlier links that were not used, expired or revoked yet, so a
  link sent to the wrong person stops working when the right one is made.
- `RecoveryLinkInfo` is `{ id, memberId, createdBy?, createdAt, expiresAt,
  signOutDevices }`: the links that can still be used. `createdBy` is absent
  for the host. Codes are never listed.
- `DELETE` revokes a link that can still be used; any other id is
  `404 not_found`.
- Creating and revoking count against the admin's limit on changes, and are
  recorded as `recoveryLinkCreated` and `recoveryLinkRevoked` (§4).
- The host makes one from the command line, for a lone owner too, with
  `partycast-server recovery-link create --member <id> [--expires 24h]
  [--keep-devices]`, which prints the web link. `--expires` takes minutes,
  hours or days (`30m`, `24h`, `7d`), at most 7 days; `--keep-devices`
  leaves the member's other devices signed in.

## 13. Sibling messages

A member's key may leave a sealed message for another of that member's keys
on the same server ([ADR 0032](../adr/0032-linked-devices-keep-each-other-up-to-date.md),
identity §16). The server never reads it. Discovery announces this with the
identity feature `inbox`.

| Endpoint                | Who    | Body → result                                                              |
| ----------------------- | ------ | -------------------------------------------------------------------------- |
| `POST /me/inbox`        | member | `{ toKey, sealed }` → `201 { id }`                                         |
| `GET /me/inbox`         | member | `[{ id, fromKey, sealed, createdAt }]` for the session's key, oldest first |
| `DELETE /me/inbox/{id}` | member | `204`                                                                      |

- `toKey` is the device id of **another current key of the same member**.
  The session's own key, a revoked key, another member's key and an unknown
  id are all `404 not_found`.
- `sealed` is base64url without padding of 1 byte to 64 KiB (identity §16);
  anything else is `400 bad_request`. The server stores the bytes and
  returns them as sent.
- At most 200 messages wait for one recipient key; one more is
  `409 inbox_full`. A message waits 30 days, then is deleted unread. Posting
  is limited to 60 messages a minute per member (`429 rate_limited`).
- A posted message is sent at once as an `inbox` event to the connections of
  the recipient key only (realtime.md §1); the member's other connections do
  not receive it. The event is not replayed on resume, so a client lists its
  inbox after every `ready`.
- `GET` lists the messages waiting for the session's key, and `DELETE`
  removes one of them once the device has it; a message that does not wait
  for the session's key is `404 not_found`.
- Revoking a key deletes the messages waiting for it and those it sent
  (§11).

## 14. Recovery phrase

A member may commit a **recovery phrase** on each server: twelve words that
give their membership back on a new device when every device is lost
([ADR 0033](../adr/0033-the-recovery-phrase.md), identity §14). The server
stores only the phrase's **commitment** (identity §14.3), which differs per
server, never the phrase, the recovery key or anything they could be derived
from. Recovering with it is `POST /auth/recover` (joining §7). Discovery
announces all of this with the identity feature `recovery`.

| Endpoint                             | Who           | Body → result                                                   |
| ------------------------------------ | ------------- | --------------------------------------------------------------- |
| `GET /me/recovery`                   | member        | `Recovery`                                                      |
| `PUT /me/recovery`                   | member, proof | `{ commitment }` → `200 Recovery` at once, `202 Recovery` waits |
| `DELETE /me/recovery`                | member, proof | `202 Recovery` with `pending`                                   |
| `POST /me/recovery/pending/approval` | member, proof | `200 Recovery`: a second device approves a pending first phrase |
| `DELETE /me/recovery/pending`        | member        | `204`: cancels the pending change                               |
| `PUT /me/recovery/snapshot`          | member        | `{ sealed }` → `204`                                            |
| `DELETE /members/{id}/recovery`      | admin         | `204`: removes the phrase and any pending change at once        |

`Recovery` is `{ set, createdAt?, createdBy?, pending? }`:

- `set`: whether a phrase is in effect, so that joining §7 accepts it.
- `createdAt`, `createdBy`: when the phrase in effect took effect, and the
  device id of the key that set it, which may be revoked since.
- `pending`: `{ action, effectiveAt, requestedBy, approvable }`, a change
  waiting. `action` is `set` (a first phrase), `replace` or `remove`, an
  open enum; `effectiveAt` is when it takes effect, seven days after it was
  asked for; `requestedBy` the device id of the key that asked;
  `approvable` whether the session's key may approve it now.

The commitment is never shown, here or anywhere.

### Proofs

`PUT`, `DELETE /me/recovery` and the approval carry a step-up proof (identity
§12) in `PartyCast-Proof`, checked as for devices (§11): action `recovery`
with the new commitment as subject, or `-` to remove the phrase; action
`approveRecovery` with the **pending** commitment as subject. The server
builds the approval's subject from the commitment pending when it checks
the proof, in the transaction that approves it, so a proof for a change that
was replaced meanwhile fails. A device learns that commitment from its
sibling (identity §16), never from the server, and SHOULD approve only one
that matches the recovery key its sibling sent. Any failure of a proof is
`401 authentication_failed`; a session token alone changes nothing here
except cancelling a pending change and storing a snapshot.

### Which changes wait

A change takes effect at once only in these cases:

- **A first phrase from a member's only device.** No phrase is in effect,
  and the session's key has been the member's only key, counting the keys
  revoked from the member, for the last seven days, or since the member
  joined when that is later: no other current key, none revoked in that
  time, and the session's key added before it began.
- **A second device approves a first phrase.** The pending action is `set`,
  the approving key is not the key that asked, and both keys were added at
  least seven days before the approval. Anything else, including nothing to
  approve, is `403 approval_not_allowed`. The phrase takes effect at the
  approval, recorded as `recoveryApproved`; `createdBy` stays the key that
  asked.
- **The old phrase replaces itself** with `newCommitment` when recovering
  (joining §7).
- **An admin removes the phrase** (below).

Every other change waits seven days (`202`): a first phrase from a member
with another device, now or recently revoked; replacing the phrase; removing
it. Replacing or removing an existing phrase cannot be approved by devices:
the phrase outranks them. A stolen, unlocked device can therefore neither
take over the phrase at once, nor by linking a device of its own to approve
it, nor by revoking the owner's other devices first; each leaves a week in
which one of the owner's devices, a moderator or a recovery link revokes it.

- `DELETE /me/recovery` with no phrase in effect is `404 not_found`; a
  pending first phrase is cancelled instead.
- A new request replaces the member's pending change, and its wait starts
  again.
- `PUT` with a commitment that another member has, in effect or pending, is
  `409 key_in_use`: one phrase recovers one membership. Only someone who
  holds that phrase, or one of its owner's devices, knows that commitment.
- A pending commitment proves nothing until it takes effect: joining §7
  ignores it.
- **Cancelling:** `DELETE /me/recovery/pending` from any current key of the
  member cancels the change, without a proof, since cancelling keeps the
  phrase as it is; with nothing pending it is `404 not_found`. Revoking the
  key that asked (§11), recovering with the phrase (joining §7) and an
  admin's removal also cancel it.

**When a change takes effect.** A pending change takes effect when its wait
ends, at `effectiveAt`, whether or not anything writes it: every read and
every use of the commitment applies the same rule to what is stored at the
same instant, so `GET /me/recovery` and joining §7 always agree, with no
background task. The next write to the member's phrase stores the result,
and records `recoverySet`, `recoveryReplaced` or `recoveryRemoved` (§4) at
`effectiveAt`. A removal that takes effect also deletes the snapshot.

### Snapshot

`PUT /me/recovery/snapshot` stores the member's sealed snapshot (identity
§14.6), replacing the last: base64url without padding of 1 byte to 64 KiB;
anything else is `400 bad_request`. The server never reads it. No endpoint
returns it except recovering with the phrase (joining §7): not the member's
own sessions, nor moderators or admins. Any current key of the member may
store one, without a proof; a bad snapshot loses only the list of servers,
which every device rewrites when it changes. An admin's removal deletes it.

### Admins

`DELETE /members/{id}/recovery` removes a member's phrase, any pending
change and their snapshot at once, under the rank rules of recovery links
(§12): admins for members ranked below them, owners for anyone else, nobody
for themselves (`403 forbidden`); an unknown member is `404 not_found`. The
actor's role is read when the request is handled, so a demoted admin can no
longer remove. A member with neither a phrase nor a pending change gets
`204` and no audit entry; otherwise it is recorded as `recoveryRemoved`
with the admin as actor.

### Limits and events

Every request of this section but `GET` counts against the member's limit
on changes (`429 rate_limited`). After any change, approval, cancellation or
recovery, the member's connections receive `recoveryUpdated` with the
`Recovery` as each connection's own key sees it: `approvable` is true only
on the connections of keys that may approve ([`realtime.md`](realtime.md)
§1). A change that takes effect when its wait ends sends nothing; clients
know `effectiveAt`.

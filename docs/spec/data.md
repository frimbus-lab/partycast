# Data Directory and Archives

**Status:** Draft. The schema and the archive format are public, stable
formats ([ADR 0010](../adr/0010-data-storage-and-portability.md)).
**Code:** [`apps/server/src/migrations`](../../apps/server/src/migrations),
[`apps/server/src/archive`](../../apps/server/src/archive).

This document specifies what a PartyCast server stores, so that hosts and
other tools can read, check and move a community's data with SQLite, tar,
zstd and age alone. Configuration is not data: the `PARTYCAST_*` variables
and the TOML file live outside the data directory.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Data directory

```text
<data_dir>/                  mode 0700
  keys/                      mode 0700
    server.key               32-byte Ed25519 seed: the server identity
    livekit.secret           32 random bytes: API secret of a managed LiveKit
    acme-account.json        the ACME account's URL and key, with [tls]
    tls-certificate.pem      the TLS certificate and its chain, with [tls]
    tls-key.pem              the TLS certificate's private key, with [tls]
  partycast.db               SQLite database, WAL mode
  partycast.db-wal           SQLite write-ahead log (while open)
  partycast.db-shm           SQLite shared memory (while open)
  blobs/sha256/ab/cd/<hex>   files, content-addressed: pictures, attachments
  blobs/.staging/            uploads being received; not data
  backups/                   scheduled backups, by default (§4)
  .partycast.lock            empty; locked by a running server and by import
```

- Every file is readable only by its owner (mode 0600), and every directory
  only by its owner (mode 0700).
- `server.key` determines the server's fingerprint (identity §3), which
  invitations pin and every member's derived key depends on. Losing it makes
  the server a different server to every member.
- `keys/` MAY gain other files. A name ending in `.tmp` is a write in
  progress, and is never part of the data.
- A blob is stored under the lowercase hex SHA-256 of its bytes, in two
  directory levels named after the digest's first four characters, and
  never changes after it is written.
- The server data is exactly `keys/`, `partycast.db` (with its `-wal` and
  `-shm` files) and `blobs/`. Other entries, such as `backups/` or a file
  system's `lost+found`, are not data; `import` leaves them alone.
- `serve` holds a shared lock on `.partycast.lock` while it runs, and
  `import` an exclusive one, so neither starts while the other runs. The
  file is not data and stays empty.
- `export` and `import` create short-lived entries whose names start with
  `.`, removed when the command finishes:
  - `.snapshot-*.db`, the database snapshot. A backup removes one left by
    an interrupted export once it has been idle for an hour; one left in
    place can be deleted while no export runs.
  - `.partycast-import`, the import's staging directory. An import removes
    one left by an interrupted import.
  - `.partycast-replaced`, where `import --replace` sets the previous data
    aside while it moves the new data in. After an interrupted import it
    may hold the only copy of the previous server, so `import` refuses to
    run while it exists: move it out of the data directory and check it
    first.

## 2. Database

`partycast.db` is a SQLite 3 database in WAL mode with foreign keys
enforced. Every table is `STRICT`. Timestamps are Unix seconds in UTC.
Identifiers are positive integers that are never reused unless noted.
Secrets (session tokens, invitation codes) are stored only as SHA-256
hashes, so a copy of the database cannot be used to sign in or join. The
server password is stored only as an Argon2id hash (`server_secrets`).

`PRAGMA user_version` is the **schema version**: the number of migrations
applied. This document describes schema version 12.

### `members`

One per person who joined, across all of their devices. A member who is
kicked, banned or leaves is deleted (chat.md §9).

| Column      | Type    | Meaning                                                                          |
| ----------- | ------- | -------------------------------------------------------------------------------- |
| `id`        | INTEGER | Member id, used by the protocol. `AUTOINCREMENT` from migration 7: never reused. |
| `nickname`  | TEXT    | Display name in this community.                                                  |
| `role`      | TEXT    | `owner`, `admin`, `moderator`, `member` or `newMember` (chat.md §1).             |
| `joined_at` | INTEGER | When the member joined.                                                          |
| `avatar`    | TEXT    | Digest of the member's picture in `blobs`; NULL: none.                           |

The `role` CHECK, here and in `invitations`, allows `newMember` from
migration 7, which rebuilds both tables anyway, so that adding the role
needs no later rebuild that would lose their `AUTOINCREMENT` counters.

### `former_members`

The nickname of each deleted member, from migration 7, so the audit log,
invitations and bans can still name them (chat.md §4). Rows are written when
a member is deleted and never removed.

| Column       | Type    | Meaning                                |
| ------------ | ------- | -------------------------------------- |
| `id`         | INTEGER | The id the member had, key.            |
| `nickname`   | TEXT    | Their nickname when they were removed. |
| `removed_at` | INTEGER | When.                                  |

### `member_keys`

The public keys a member signs in with, one per device: its devices
(chat.md §11). Deleting a member deletes its keys. Migration 11 rebuilt the
table with an id, keeping its rows in order; keys from before it have no
label and `enrolled_via` `unknown`.

| Column         | Type    | Meaning                                                                                                     |
| -------------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| `id`           | INTEGER | The device id (`Device.id`), `AUTOINCREMENT` from migration 11: never reused.                               |
| `public_key`   | TEXT    | The member's per-server public key (identity §5), unique. Sessions refer to it.                             |
| `member_id`    | INTEGER | The member it belongs to.                                                                                   |
| `added_at`     | INTEGER | When the key was added.                                                                                     |
| `label`        | TEXT    | From migration 11: the device's name; NULL: none.                                                           |
| `enrolled_via` | TEXT    | From migration 11: `join`, `device`, `recoveryLink`, `recoveryPhrase` or `unknown` (the default), no CHECK. |
| `added_by`     | INTEGER | From migration 11: the id of the key whose device invitation enrolled it. Not a foreign key.                |
| `last_seen_at` | INTEGER | From migration 11: the day of its last sign-in, at 00:00 UTC; NULL: none since.                             |

### `revoked_keys`

From migration 11: keys revoked from a member who still is one (chat.md
§11). Such a key signing in gets `device_revoked`; banning the member bans
these keys too. Deleting the member deletes them.

| Column       | Type    | Meaning                                                                  |
| ------------ | ------- | ------------------------------------------------------------------------ |
| `public_key` | TEXT    | The revoked key, key. Revoking a key again replaces its row.             |
| `member_id`  | INTEGER | The member it was revoked from.                                          |
| `key_id`     | INTEGER | The id it had in `member_keys`.                                          |
| `revoked_at` | INTEGER | When.                                                                    |
| `revoked_by` | INTEGER | The member who revoked it, themselves or a moderator; NULL for the host. |

### `device_invitations`

From migration 11: device invitations, a member's own codes to enroll
another of their devices, and recovery links, an admin's or the host's codes
for another member (ADR 0029, 0034, chat.md §11 and §12, joining §5). Codes
are stored only as SHA-256 hashes and used once. A row stays after it is
used, expired or revoked. Deleting the member deletes them.

| Column             | Type    | Meaning                                                       |
| ------------------ | ------- | ------------------------------------------------------------- |
| `id`               | INTEGER | `AUTOINCREMENT`.                                              |
| `code_hash`        | BLOB    | SHA-256 of the code, unique.                                  |
| `member_id`        | INTEGER | The member the code enrolls a key for.                        |
| `kind`             | TEXT    | `device` or `recovery`.                                       |
| `created_by`       | INTEGER | The member who made it, not a foreign key; NULL for the host. |
| `created_by_key`   | INTEGER | The key id that made a device invitation.                     |
| `created_at`       | INTEGER | When.                                                         |
| `expires_at`       | INTEGER | When it stops working.                                        |
| `sign_out_devices` | INTEGER | 1 when using a recovery link revokes the member's other keys. |
| `used_at`          | INTEGER | When it was used; NULL: not yet.                              |
| `used_by_key`      | INTEGER | The key id it enrolled.                                       |
| `revoked_at`       | INTEGER | When it was revoked; NULL: not revoked.                       |

### `recovery`

From migration 11: a member's recovery phrase (ADR 0033, chat.md §14), at
most one row per member. Key ids are `member_keys` ids. A pending change
whose wait is over is in effect whether or not the row was rewritten: the
server reads `pending_*` over `commitment` once `pending_at` is seven days
old, and stores the result at the member's next change. Deleting the member
deletes the row; revoking the key that asked for a pending change cancels
the change. Commitments are 32 bytes, never the phrase or its keys.

| Column               | Type    | Meaning                                                    |
| -------------------- | ------- | ---------------------------------------------------------- |
| `member_id`          | INTEGER | The member, key.                                           |
| `commitment`         | BLOB    | The phrase's commitment, unique; NULL: no phrase.          |
| `created_at`         | INTEGER | When the phrase took effect.                               |
| `created_by_key`     | INTEGER | The key that set it.                                       |
| `pending_action`     | TEXT    | A change waiting seven days: `set`, `replace` or `remove`. |
| `pending_commitment` | BLOB    | The commitment it would set.                               |
| `pending_at`         | INTEGER | When the change was asked for.                             |
| `pending_by_key`     | INTEGER | The key that asked for it.                                 |
| `snapshot`           | BLOB    | The member's sealed snapshot, as a device stored it.       |
| `snapshot_at`        | INTEGER | When it was stored.                                        |

### `inbox`

From migration 11: sealed messages between a member's devices, waiting for
the recipient key (ADR 0032, chat.md §13). Deleting the member or the
recipient key deletes them; revoking a key also deletes the messages it
sent. The server deletes expired rows when a message is posted.

| Column       | Type    | Meaning                                  |
| ------------ | ------- | ---------------------------------------- |
| `id`         | INTEGER | `AUTOINCREMENT`.                         |
| `member_id`  | INTEGER | The member whose devices these are.      |
| `to_key`     | INTEGER | The recipient key id (`member_keys.id`). |
| `from_key`   | INTEGER | The sender key id.                       |
| `sealed`     | BLOB    | The sealed message.                      |
| `created_at` | INTEGER | When it was posted.                      |
| `expires_at` | INTEGER | When it is deleted unread.               |

### `sessions`

Signed-in devices. Deleting a key deletes its sessions.

| Column       | Type    | Meaning                           |
| ------------ | ------- | --------------------------------- |
| `token_hash` | BLOB    | SHA-256 of the bearer token, key. |
| `public_key` | TEXT    | The key that signed in.           |
| `created_at` | INTEGER | When the session started.         |
| `expires_at` | INTEGER | When the token stops working.     |

### `invitations`

| Column       | Type    | Meaning                                                                                  |
| ------------ | ------- | ---------------------------------------------------------------------------------------- |
| `id`         | INTEGER | Invitation id.                                                                           |
| `code_hash`  | BLOB    | SHA-256 of the invitation code, unique.                                                  |
| `role`       | TEXT    | The role of whoever joins with it.                                                       |
| `max_uses`   | INTEGER | How many people can join with it; NULL for unlimited.                                    |
| `uses`       | INTEGER | How many have.                                                                           |
| `expires_at` | INTEGER | When it stops working; NULL for never.                                                   |
| `created_by` | INTEGER | The member who created it, kept once they are deleted; NULL for the host's command line. |
| `created_at` | INTEGER | When it was created.                                                                     |
| `revoked_at` | INTEGER | When it was revoked; NULL while valid.                                                   |

### `channels`

| Column       | Type    | Meaning                                                                                      |
| ------------ | ------- | -------------------------------------------------------------------------------------------- |
| `id`         | INTEGER | Channel id. Migration 2 creates `general` as id 1; migration 8 creates `welcome` at the top. |
| `name`       | TEXT    | Channel name.                                                                                |
| `kind`       | TEXT    | `text` or, from migration 5, `voice`.                                                        |
| `position`   | INTEGER | Sort order, ascending; ties sort by id.                                                      |
| `created_at` | INTEGER | When it was created.                                                                         |

### `messages`

Deleting a channel deletes its messages. A deleted message is removed, not
marked.

| Column             | Type    | Meaning                                                                                          |
| ------------------ | ------- | ------------------------------------------------------------------------------------------------ |
| `id`               | INTEGER | Message id. `AUTOINCREMENT`: ids are history cursors and are never reused.                       |
| `channel_id`       | INTEGER | The channel.                                                                                     |
| `author_id`        | INTEGER | The author; NULL once the author is deleted.                                                     |
| `content`          | TEXT    | The text, as chat.md §3 and §6 define it.                                                        |
| `reply_to`         | INTEGER | The message it replies to; NULL if none. Not a foreign key: it survives that message's deletion. |
| `created_at`       | INTEGER | When it was sent.                                                                                |
| `edited_at`        | INTEGER | When it was last edited; NULL if never.                                                          |
| `silent`           | INTEGER | 1 if it notifies nobody (chat.md §3), else 0.                                                    |
| `reply_mention_id` | INTEGER | The replied-to author the reply mentions; NULL if none.                                          |

### `mentions`

Who a message mentions, kept in step with its content.

| Column       | Type    | Meaning                |
| ------------ | ------- | ---------------------- |
| `member_id`  | INTEGER | The mentioned member.  |
| `message_id` | INTEGER | The message.           |
| `channel_id` | INTEGER | The message's channel. |

### `reactions`

| Column       | Type    | Meaning                 |
| ------------ | ------- | ----------------------- |
| `message_id` | INTEGER | The message.            |
| `emoji`      | TEXT    | The emoji (chat.md §3). |
| `member_id`  | INTEGER | Who reacted.            |
| `created_at` | INTEGER | When.                   |

### `read_states`

| Column         | Type    | Meaning                                    |
| -------------- | ------- | ------------------------------------------ |
| `member_id`    | INTEGER | The member.                                |
| `channel_id`   | INTEGER | The channel.                               |
| `last_read_id` | INTEGER | The newest message id the member has read. |

### `audit_log`

Administrative changes (chat.md §4), written in the same transaction as the
change.
Rows are never updated.

| Column      | Type    | Meaning                                                                                                                                                                                                                                                                                                                      |
| ----------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | INTEGER | Entry id, `AUTOINCREMENT`.                                                                                                                                                                                                                                                                                                   |
| `at`        | INTEGER | When.                                                                                                                                                                                                                                                                                                                        |
| `actor_id`  | INTEGER | Who, kept after they are deleted (not a foreign key); NULL for the host's command line.                                                                                                                                                                                                                                      |
| `action`    | TEXT    | `memberJoined`, `roleChanged`, `invitationCreated`, `invitationRevoked`, `channelCreated`, `channelUpdated`, `channelDeleted`, `messageDeleted`, `memberRenamed`, `memberKicked`, `memberBanned`, `memberLeft`, `memberUnbanned`, `serverUpdated`, `attachmentDeleted`, `passwordSet`, `passwordRemoved` or `deviceRevoked`. |
| `target_id` | INTEGER | The member, invitation, channel, message, attachment or ban acted on; none for `serverUpdated`, `passwordSet` and `passwordRemoved`.                                                                                                                                                                                         |
| `detail`    | TEXT    | Action-specific text, such as the role an invitation grants.                                                                                                                                                                                                                                                                 |

### `bans`

Members a moderator banned (chat.md §9). Lifting a ban deletes its row and
its keys.

| Column      | Type    | Meaning                                                          |
| ----------- | ------- | ---------------------------------------------------------------- |
| `id`        | INTEGER | Ban id, `AUTOINCREMENT`.                                         |
| `member_id` | INTEGER | The id the member had. Not a foreign key: the member is deleted. |
| `nickname`  | TEXT    | The nickname they had.                                           |
| `role`      | TEXT    | The role they had, which decides who may lift the ban.           |
| `banned_by` | INTEGER | The member who banned them, kept after they are deleted.         |
| `banned_at` | INTEGER | When.                                                            |

### `banned_keys`

| Column       | Type    | Meaning                                                                                                                     |
| ------------ | ------- | --------------------------------------------------------------------------------------------------------------------------- |
| `public_key` | TEXT    | A key the banned member signed in with, or one revoked from them, key. A key already banned with another ban stays with it. |
| `ban_id`     | INTEGER | The ban. Deleting the ban deletes its keys.                                                                                 |

### `watch_links`

From migration 12: members' live watch links (voice.md §8,
[ADR 0038](../adr/0038-watching-a-screen-share-in-a-browser.md)). A row is
deleted when its link ends; deleting the member, or revoking the key that
created it, deletes it.

| Column       | Type    | Meaning                                                                         |
| ------------ | ------- | ------------------------------------------------------------------------------- |
| `id`         | INTEGER | The link's id, `AUTOINCREMENT`: never reused. Its watch room is named after it. |
| `code_hash`  | BLOB    | SHA-256 of the link's code, unique. The code itself is never stored.            |
| `member_id`  | INTEGER | The member sharing, unique: a member has at most one live link.                 |
| `key_id`     | INTEGER | The `member_keys` id of the key whose session created it.                       |
| `created_at` | INTEGER | When it was created.                                                            |
| `expires_at` | INTEGER | 24 hours after `created_at`: the link ends then at the latest.                  |

### `server_profile`

The community's own profile (chat.md §8): exactly one row, with `id` 1.

| Column               | Type    | Meaning                                                                                  |
| -------------------- | ------- | ---------------------------------------------------------------------------------------- |
| `id`                 | INTEGER | Always 1.                                                                                |
| `icon`               | TEXT    | Digest of the server's icon in `blobs`; NULL: none.                                      |
| `welcome_channel_id` | INTEGER | From migration 8: the welcome channel; NULL: none. Deleting the channel sets it to NULL. |

### `server_secrets`

From migration 10: the server password (joining §4), exactly one row, with
`id` 1. Archives carry it like every other table; they are always
encrypted.

| Column                | Type    | Meaning                                                                                |
| --------------------- | ------- | -------------------------------------------------------------------------------------- |
| `id`                  | INTEGER | Always 1.                                                                              |
| `password_hash`       | TEXT    | The password's Argon2id hash as a PHC string; NULL: no password is set.                |
| `password_role`       | TEXT    | The role people who join with the password get: `newMember` (the default) or `member`. |
| `password_changed_at` | INTEGER | When the password was last set or removed; NULL: never.                                |

### `blobs`

What each file in `blobs/` is (ADR 0010). The bytes are at
`blobs/sha256/ab/cd/<digest>` in the data directory, and match the digest.

| Column        | Type    | Meaning                                                                                                |
| ------------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `digest`      | TEXT    | Lowercase hex SHA-256 of the bytes, key.                                                               |
| `kind`        | TEXT    | What the blob is for: `avatar`, a picture; from migration 9, `attachment`, a file sent with a message. |
| `media_type`  | TEXT    | What the bytes are, such as `image/png`.                                                               |
| `size`        | INTEGER | Bytes.                                                                                                 |
| `width`       | INTEGER | Pixels, for images; NULL otherwise.                                                                    |
| `height`      | INTEGER | Pixels, for images; NULL otherwise.                                                                    |
| `uploaded_by` | INTEGER | The member who uploaded it; NULL once that member is deleted.                                          |
| `created_at`  | INTEGER | When it was first stored.                                                                              |

Member pictures and the server's icon are PNG files the server encoded
itself, square, at most 512 pixels a side, without metadata (profiles.md,
ADR 0023). A picture that no member shows, that is not the icon and that no
attachment shares bytes with is deleted when it is replaced or removed; a
member's uploads that were never shown stay, at most five (ADR 0013), until
the member is deleted.

Attachments are stored as they were uploaded; `media_type`, `width` and
`height` are what the server read from the bytes (chat.md §10). Two
attachments with the same bytes share one blob.

### `attachments`

From migration 9: files sent with messages, or waiting for one (chat.md §10,
ADR 0025). Deleting the message or the channel deletes them.

| Column        | Type    | Meaning                                                             |
| ------------- | ------- | ------------------------------------------------------------------- |
| `id`          | INTEGER | Attachment id, used by the protocol. `AUTOINCREMENT`: never reused. |
| `digest`      | TEXT    | Its bytes, in `blobs`.                                              |
| `name`        | TEXT    | The file name, sanitized by the server: 1 to 128 characters.        |
| `channel_id`  | INTEGER | The channel it was uploaded to.                                     |
| `message_id`  | INTEGER | The message that took it; NULL while pending.                       |
| `position`    | INTEGER | Its place among the message's attachments, from 0.                  |
| `uploaded_by` | INTEGER | The member who uploaded it; NULL once that member is deleted.       |
| `created_at`  | INTEGER | When it was uploaded.                                               |

### The sweep

`serve` sweeps at start and every hour, holding the database: it deletes
pending attachments older than 24 hours; blob records nothing references
(an `attachment` blob no attachment uses, an `avatar` nothing shows whose
uploader is gone); and files under `blobs/sha256` without a record that
have not changed for an hour. Uploads are written to `blobs/.staging`,
which a start empties, and moved into place under their digest.

## 3. Archives

`partycast-server export` and scheduled backups write the same archive, and
`import` reads it. Its file name SHOULD end in `.tar.zst.age`, which names
its layers from the inside out:

1. a **tar** stream (POSIX ustar with GNU extensions);
2. compressed as one **zstd** frame;
3. encrypted in the **age** format (v1) with a passphrase (an `scrypt`
   stanza, and no other recipients).

The scrypt work factor is fixed at `N = 2^18` (`log_n` 18): 256 MiB of
memory and about a second of work on a small server, whatever host writes
the archive. An importer accepts work factors up to 22 (4 GiB of memory),
which is the bound of the `age` tool itself, and refuses a higher one before
doing any of the work. So an archive from any PartyCast server imports on
any other, and so does one that `age` wrote with a passphrase.

An archive holds the server's private key, every message and every table of
the database unchanged, devices, revoked keys and recovery included, so it
MUST NOT be written unencrypted, and SHOULD be created with mode 0600. Standard
tools read it: `age -d archive.tar.zst.age | zstd -d | tar -t`.

### Members

| Member                     | Content                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| `manifest.json`            | First member: the manifest (below).                                                                 |
| `partycast.db`             | A consistent snapshot of the database, taken with SQLite's online backup API while the server runs. |
| `keys/<name>`              | Every file in `keys/`.                                                                              |
| `blobs/sha256/ab/cd/<hex>` | Every blob, at its path in the data directory.                                                      |

Every member is a regular file. Paths use `/` and are relative; no other
paths, links or directories appear. A writer SHOULD set each member's mode
to 0600; a reader MUST ignore modes, owners and times and create files
owner-only.

### Manifest

A JSON object with camelCase names:

| Field             | Type    | Meaning                                                                                                                     |
| ----------------- | ------- | --------------------------------------------------------------------------------------------------------------------------- |
| `formatVersion`   | integer | The archive format, `1`.                                                                                                    |
| `software`        | string  | The program that wrote it, `partycast-server`.                                                                              |
| `softwareVersion` | string  | Its version.                                                                                                                |
| `schemaVersion`   | integer | `PRAGMA user_version` of the `partycast.db` member.                                                                         |
| `fingerprint`     | string  | The fingerprint of `keys/server.key` (identity §3).                                                                         |
| `createdAt`       | integer | When the snapshot was taken, Unix seconds.                                                                                  |
| `records`         | object  | Table name to row count in the snapshot.                                                                                    |
| `files`           | array   | One object per other member, in archive order: `path` (string), `size` (bytes) and `sha256` (lowercase hex of its content). |

```json
{
  "formatVersion": 1,
  "software": "partycast-server",
  "softwareVersion": "0.1.0",
  "schemaVersion": 4,
  "fingerprint": "pc1-kzdvvj2umnduyauf35o36k6kw462mujv",
  "createdAt": 1795696496,
  "records": { "channels": 1, "members": 3, "messages": 120 },
  "files": [
    { "path": "partycast.db", "size": 86016, "sha256": "388e…87c1" },
    { "path": "keys/server.key", "size": 32, "sha256": "2f52…9511" }
  ]
}
```

### Importing

An importer MUST, before it changes the data directory:

1. refuse a data directory that already holds server data (§1) unless the
   operator asked to replace it, refuse one a running server or another
   import uses, and refuse one that holds `.partycast-replaced`;
2. refuse a `formatVersion` or `schemaVersion` newer than it supports;
3. check that the members are exactly `manifest.json` followed by the files
   the manifest lists, each with the listed size and SHA-256, and each blob
   named after its digest;
4. check that the database passes `PRAGMA integrity_check`, has the
   manifest's schema version, and that `keys/server.key` has the manifest's
   fingerprint.

Then it migrates an older schema forward and moves the data into place.
`partycast-server import` unpacks into `.partycast-import` inside the data
directory for these checks, so a failed import changes no server data. To
replace data, it moves the old entries into `.partycast-replaced`, moves the
new ones in, and deletes the old ones; if a move fails, it moves everything
back.

## 4. Backups

`serve` writes a backup every `backup.interval` (default `24h`, or `off`)
into `backup.dir` (default `<data_dir>/backups`), named
`partycast-<YYYYMMDDTHHMMSSZ>.tar.zst.age` in UTC. Each is written under a
temporary name and renamed when complete. After each backup the oldest
files with that name pattern are deleted until `backup.keep` (default 7)
remain; other files are never touched. A failed backup is logged and tried
again one interval later. The first backup after a start comes one interval
after the newest existing one.

Backups need a passphrase, from `PARTYCAST_BACKUP_PASSPHRASE` or from the
file `PARTYCAST_BACKUP_PASSPHRASE_FILE` names (one trailing line break is
ignored). Without one, `serve` writes no backups and logs a warning.

Before `serve` migrates a database of an older schema version (§5), it
writes a backup into `backup.dir` when a passphrase is configured, named
`partycast-<YYYYMMDDTHHMMSSZ>-pre-migration-<from>-to-<to>.tar.zst.age`
with the schema versions before and after. The newest three of these are
kept; `backup.keep` does not count them. If this backup fails, `serve`
stops without migrating. Without a passphrase it logs a warning and
migrates. A new database, or one already at the server's schema version,
is not backed up first (ADR 0015).

A backup directory inside the data directory protects against mistakes, not
against losing the disk. Point `backup.dir` at another disk or volume, and
copy backups off the host.

## 5. Compatibility

- Migrations only move forward and are never edited once released. Each
  one increments the schema version, and changes to this document ship
  with it.
- A server opens a database of an older schema version and migrates it; it
  refuses one of a newer version. `import` follows the same rule. Only
  `serve` migrates, after the backup of §4, holding the data directory
  alone; other commands refuse a database that needs migrating.
- `formatVersion` changes only when a reader of the previous version would
  misread an archive. New manifest fields and new tables do not change it,
  and readers MUST ignore manifest fields they do not know.
- A release MUST NOT change `formatVersion` together with a schema
  migration. Rolling back such an upgrade means importing the
  pre-migration backup (§4) with the previous release, which refuses a
  newer `formatVersion` (ADR 0015).
- An archive's database is a plain SQLite database: any SQLite 3 tool can
  read the snapshot, and a newer server can import an archive from any
  older one.
- Removing or changing the meaning of a column is a breaking change: it
  needs a migration that converts existing rows, and this document's
  history records it.

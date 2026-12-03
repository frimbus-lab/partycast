-- Devices and recovery (ADR 0029 to 0034, data.md §2). Every table the
-- devices, recovery and pairing work needs is created here, used or not yet,
-- so that the releases that use them need no migration.

-- A member's keys become devices: each gets a stable id (`Device.id`, the
-- subject of step-up proofs), never handed out again, and what the device
-- list shows. Rows keep their order, so ids follow the order keys were
-- added. `sessions.public_key` keeps referring to `public_key`, which stays
-- unique; the runner turns foreign keys off around migrations, so sessions
-- survive the rebuild. Existing keys have no label and were enrolled in a
-- way nobody recorded.
CREATE TABLE member_keys_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    public_key TEXT NOT NULL UNIQUE,
    member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL,
    -- The device's name, under the nickname rules; NULL: none.
    label TEXT,
    -- `join`, `device`, `recoveryLink`, `recoveryPhrase` or `unknown`: an
    -- open enum, so no CHECK.
    enrolled_via TEXT NOT NULL DEFAULT 'unknown',
    -- The id of the key whose device invitation enrolled this one. Not a
    -- foreign key: that key may be revoked since.
    added_by INTEGER,
    -- The day of the last sign-in, Unix seconds at 00:00 UTC.
    last_seen_at INTEGER
) STRICT;

INSERT INTO member_keys_new (public_key, member_id, added_at)
    SELECT public_key, member_id, added_at FROM member_keys ORDER BY rowid;

DROP TABLE member_keys;
ALTER TABLE member_keys_new RENAME TO member_keys;

CREATE INDEX member_keys_member ON member_keys (member_id);

-- Keys revoked from a member who is still one. Such a key signing in is
-- refused with `device_revoked`; banning the member bans these keys too.
-- They go with the member.
CREATE TABLE revoked_keys (
    public_key TEXT PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
    -- The id the key had in member_keys.
    key_id INTEGER NOT NULL,
    revoked_at INTEGER NOT NULL,
    -- The member who revoked it: themselves or a moderator. NULL: the host.
    revoked_by INTEGER
) STRICT;

CREATE INDEX revoked_keys_by_member ON revoked_keys (member_id);

-- Device invitations (a member's own, to enroll another of their devices)
-- and recovery links (an administrator's, for another member): codes bound
-- to a member, stored only as SHA-256 hashes, used once.
CREATE TABLE device_invitations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code_hash BLOB NOT NULL UNIQUE,
    member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('device', 'recovery')),
    -- The member who made it; NULL: the host. Not a foreign key, as in
    -- `invitations`.
    created_by INTEGER,
    -- The key id that made it, for a device invitation.
    created_by_key INTEGER,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    -- A recovery link that revokes the member's other keys when used.
    sign_out_devices INTEGER NOT NULL DEFAULT 0,
    used_at INTEGER,
    -- The key id it enrolled.
    used_by_key INTEGER,
    revoked_at INTEGER
) STRICT;

CREATE INDEX device_invitations_by_member ON device_invitations (member_id);

-- A member's recovery phrase: its commitment, a change waiting seven days,
-- and the sealed snapshot of their servers. Key ids are member_keys ids.
CREATE TABLE recovery (
    member_id INTEGER PRIMARY KEY REFERENCES members (id) ON DELETE CASCADE,
    -- NULL: no phrase yet, only a pending first one.
    commitment BLOB UNIQUE,
    created_at INTEGER,
    created_by_key INTEGER,
    pending_action TEXT CHECK (pending_action IN ('set', 'replace', 'remove')),
    pending_commitment BLOB,
    -- When the pending change was asked for.
    pending_at INTEGER,
    pending_by_key INTEGER,
    snapshot BLOB,
    snapshot_at INTEGER
) STRICT;

-- Sealed messages between a member's devices, waiting for the recipient
-- key. Revoking that key deletes them.
CREATE TABLE inbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
    to_key INTEGER NOT NULL REFERENCES member_keys (id) ON DELETE CASCADE,
    from_key INTEGER NOT NULL,
    sealed BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX inbox_by_recipient ON inbox (to_key);
CREATE INDEX inbox_by_member ON inbox (member_id);

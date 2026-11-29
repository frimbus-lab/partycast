-- New members (chat.md §1): someone who joins through an invitation that needs
-- approval has the role `newMember` until a moderator makes them a member.
-- SQLite cannot change a CHECK constraint, so `members` and `invitations` are
-- rebuilt; the runner turns foreign keys off around migrations and checks
-- them before committing, so rows that refer to them stay.
CREATE TABLE members_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nickname TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'moderator', 'member', 'newMember')),
    joined_at INTEGER NOT NULL,
    avatar TEXT REFERENCES blobs (digest)
) STRICT;

INSERT INTO members_new (id, nickname, role, joined_at, avatar)
    SELECT id, nickname, role, joined_at, avatar FROM members;

DROP TABLE members;
ALTER TABLE members_new RENAME TO members;

CREATE INDEX members_by_avatar ON members (avatar);

CREATE TABLE invitations_new (
    id INTEGER PRIMARY KEY,
    code_hash BLOB NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'moderator', 'member', 'newMember')),
    max_uses INTEGER CHECK (max_uses > 0),
    uses INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    created_by INTEGER REFERENCES members (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
) STRICT;

INSERT INTO invitations_new
    (id, code_hash, role, max_uses, uses, expires_at, created_by, created_at, revoked_at)
    SELECT id, code_hash, role, max_uses, uses, expires_at, created_by, created_at, revoked_at
    FROM invitations;

DROP TABLE invitations;
ALTER TABLE invitations_new RENAME TO invitations;

-- The welcome channel (chat.md §8): where new members land, and the only
-- channel they see. Deleting it leaves none.
ALTER TABLE server_profile
    ADD COLUMN welcome_channel_id INTEGER REFERENCES channels (id) ON DELETE SET NULL;

-- Every server gets a `welcome` text channel at the top, designated as the
-- welcome channel: a new server has it next to `general`, and an existing
-- one gets it above its channels. Channels have no language, so the name is
-- the same everywhere.
UPDATE channels SET position = position + 1;

INSERT INTO channels (name, kind, position, created_at) VALUES ('welcome', 'text', 0, unixepoch());

UPDATE server_profile SET welcome_channel_id = last_insert_rowid() WHERE id = 1;

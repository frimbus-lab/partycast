-- Members can now be deleted (kicked, banned or leaving), and their ids stay
-- in messages' history, the audit log and bans, so an id must never be
-- handed out again: the table is rebuilt with AUTOINCREMENT. It already
-- allows `newMember`, the role the same release adds for people waiting for
-- approval, so that no later migration drops the table and, with it, the
-- AUTOINCREMENT counter that keeps ids from coming back. The runner turns
-- foreign keys off around migrations and checks them before committing, so
-- rows that refer to members stay.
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

-- Who removed members were (chat.md §9): the audit log, invitations and bans
-- keep naming them by id, so their nickname stays readable after they go.
CREATE TABLE former_members (
    id INTEGER PRIMARY KEY,
    nickname TEXT NOT NULL,
    removed_at INTEGER NOT NULL
) STRICT;

-- The audit log and invitations keep the id of a member who is gone, rather
-- than forgetting who acted or who invited (former_members has their name),
-- so `actor_id` and `created_by` are no longer foreign keys. NULL still means
-- the host's command line.
CREATE TABLE audit_log_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    actor_id INTEGER,
    action TEXT NOT NULL,
    target_id INTEGER,
    detail TEXT
) STRICT;

INSERT INTO audit_log_new (id, at, actor_id, action, target_id, detail)
    SELECT id, at, actor_id, action, target_id, detail FROM audit_log;

DROP TABLE audit_log;
ALTER TABLE audit_log_new RENAME TO audit_log;

CREATE TABLE invitations_new (
    id INTEGER PRIMARY KEY,
    code_hash BLOB NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'moderator', 'member', 'newMember')),
    max_uses INTEGER CHECK (max_uses > 0),
    uses INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    created_by INTEGER,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
) STRICT;

INSERT INTO invitations_new
    (id, code_hash, role, max_uses, uses, expires_at, created_by, created_at, revoked_at)
    SELECT id, code_hash, role, max_uses, uses, expires_at, created_by, created_at, revoked_at
    FROM invitations;

DROP TABLE invitations;
ALTER TABLE invitations_new RENAME TO invitations;

CREATE INDEX invitations_by_creator ON invitations (created_by);

-- Bans (chat.md §1): a banned member is deleted like a kicked one, and every
-- key they signed in with is kept here so no invitation lets it join again.
-- `member_id` is the id they had, not a foreign key: ids are never reused.
-- `role` is the one they had, which decides who may lift the ban; it has no
-- CHECK so that a later role needs no rebuild of this table.
CREATE TABLE bans (
    -- AUTOINCREMENT: the audit log names lifted bans by id.
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL,
    nickname TEXT NOT NULL,
    role TEXT NOT NULL,
    -- The member who banned them, a current or a former member.
    banned_by INTEGER NOT NULL,
    banned_at INTEGER NOT NULL
) STRICT;

CREATE TABLE banned_keys (
    public_key TEXT PRIMARY KEY,
    ban_id INTEGER NOT NULL REFERENCES bans (id) ON DELETE CASCADE
) STRICT;

CREATE INDEX banned_keys_by_ban ON banned_keys (ban_id);

-- The community's own profile (chat.md §8): one row. The icon is an avatar
-- blob, encoded like a member's picture (ADR 0023); NULL shows initials.
CREATE TABLE server_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    icon TEXT REFERENCES blobs (digest)
) STRICT;

INSERT INTO server_profile (id) VALUES (1);

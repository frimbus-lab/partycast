-- Bans (chat.md §1): a banned member is deleted like a kicked one, and every
-- key they signed in with is kept here so no invitation lets it join again.
-- `member_id` is the id they had, not a foreign key: ids are never reused.
-- `role` is the one they had, which decides who may lift the ban; it has no
-- CHECK so that a later role needs no rebuild of this table.
CREATE TABLE bans (
    id INTEGER PRIMARY KEY,
    member_id INTEGER NOT NULL,
    nickname TEXT NOT NULL,
    role TEXT NOT NULL,
    -- NULL once the member who banned them is deleted.
    banned_by INTEGER REFERENCES members (id) ON DELETE SET NULL,
    banned_at INTEGER NOT NULL
) STRICT;

CREATE TABLE banned_keys (
    public_key TEXT PRIMARY KEY,
    ban_id INTEGER NOT NULL REFERENCES bans (id) ON DELETE CASCADE
) STRICT;

CREATE INDEX banned_keys_by_ban ON banned_keys (ban_id);

-- The community's own profile (chat.md §8): one row. The icon is an avatar
-- blob, encoded like a member's picture (ADR 0022); NULL shows initials.
CREATE TABLE server_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    icon TEXT REFERENCES blobs (digest)
) STRICT;

INSERT INTO server_profile (id) VALUES (1);

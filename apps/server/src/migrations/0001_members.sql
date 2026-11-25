CREATE TABLE members (
    id INTEGER PRIMARY KEY,
    nickname TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'moderator', 'member')),
    joined_at INTEGER NOT NULL
) STRICT;

-- A member signs in with any of its keys: one per linked device or recovery phrase.
CREATE TABLE member_keys (
    public_key TEXT PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL
) STRICT;

CREATE INDEX member_keys_member ON member_keys (member_id);

-- Tokens and invitation codes are stored only as SHA-256 hashes.
CREATE TABLE sessions (
    token_hash BLOB PRIMARY KEY,
    public_key TEXT NOT NULL REFERENCES member_keys (public_key) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX sessions_expiry ON sessions (expires_at);
CREATE INDEX sessions_key ON sessions (public_key);

CREATE TABLE invitations (
    id INTEGER PRIMARY KEY,
    code_hash BLOB NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'moderator', 'member')),
    -- NULL: unlimited uses, or no expiry.
    max_uses INTEGER CHECK (max_uses > 0),
    uses INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    -- NULL: created by the host from the command line.
    created_by INTEGER REFERENCES members (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
) STRICT;

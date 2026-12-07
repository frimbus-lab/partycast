-- Watch links (ADR 0038, voice.md §8): a member's invitation for browser
-- guests to watch their screen share. The code is stored only as its SHA-256
-- hash. A member has at most one. A link belongs to the key that created it,
-- so revoking that key deletes it, as removing the member does.
CREATE TABLE watch_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code_hash BLOB NOT NULL UNIQUE,
    member_id INTEGER NOT NULL UNIQUE REFERENCES members (id) ON DELETE CASCADE,
    key_id INTEGER NOT NULL REFERENCES member_keys (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    -- 24 hours after `created_at`: the link ends then at the latest.
    expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX watch_links_key ON watch_links (key_id);

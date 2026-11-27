-- Voice channels (voice.md §1). SQLite cannot change a CHECK constraint, so
-- the table is rebuilt; the runner turns foreign keys off around migrations
-- and checks them before committing, so rows that refer to channels stay.
CREATE TABLE channels_new (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('text', 'voice')),
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

INSERT INTO channels_new (id, name, kind, position, created_at)
    SELECT id, name, kind, position, created_at FROM channels;

DROP TABLE channels;
ALTER TABLE channels_new RENAME TO channels;

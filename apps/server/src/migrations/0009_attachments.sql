-- Files sent with messages (ADR 0025, chat.md §10).

-- Blobs gain the kind `attachment`. Changing a CHECK means rebuilding the
-- table; the runner turns foreign keys off around migrations and checks them
-- before committing, so the members and server icon that refer to blobs
-- stay. The new table takes the old one's name, which those references use.
CREATE TABLE blobs_new (
    digest TEXT PRIMARY KEY CHECK (length(digest) = 64),
    kind TEXT NOT NULL CHECK (kind IN ('avatar', 'attachment')),
    media_type TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size > 0),
    width INTEGER CHECK (width > 0),
    height INTEGER CHECK (height > 0),
    uploaded_by INTEGER REFERENCES members (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
) STRICT;

INSERT INTO blobs_new (digest, kind, media_type, size, width, height, uploaded_by, created_at)
    SELECT digest, kind, media_type, size, width, height, uploaded_by, created_at FROM blobs;

DROP TABLE blobs;
ALTER TABLE blobs_new RENAME TO blobs;

CREATE INDEX blobs_by_uploader ON blobs (uploaded_by);
CREATE INDEX blobs_by_kind ON blobs (kind);

-- One per file uploaded: pending (no message) until a message takes it.
-- Uploads of the same bytes share one blob.
CREATE TABLE attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    digest TEXT NOT NULL REFERENCES blobs (digest),
    -- Sanitized by the server: 1 to 128 characters.
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 128),
    channel_id INTEGER NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    -- NULL while pending.
    message_id INTEGER REFERENCES messages (id) ON DELETE CASCADE,
    -- Order within the message.
    position INTEGER NOT NULL DEFAULT 0,
    -- NULL once the member is deleted.
    uploaded_by INTEGER REFERENCES members (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX attachments_by_message ON attachments (message_id, position);
CREATE INDEX attachments_by_digest ON attachments (digest);
CREATE INDEX attachments_pending ON attachments (uploaded_by, created_at) WHERE message_id IS NULL;

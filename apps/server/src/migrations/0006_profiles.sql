-- Files kept as content-addressed blobs (ADR 0010): what each one is. The
-- bytes are in blobs/sha256/ab/cd/<digest> in the data directory.
CREATE TABLE blobs (
    digest TEXT PRIMARY KEY CHECK (length(digest) = 64),
    -- What the blob is for; only an avatar can be a member's picture.
    kind TEXT NOT NULL CHECK (kind IN ('avatar')),
    media_type TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size > 0),
    -- Pixels, for images.
    width INTEGER CHECK (width > 0),
    height INTEGER CHECK (height > 0),
    -- NULL: the member is gone, or the host added it.
    uploaded_by INTEGER REFERENCES members (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX blobs_by_uploader ON blobs (uploaded_by);

-- The member's picture on this server; NULL shows initials.
ALTER TABLE members ADD COLUMN avatar TEXT REFERENCES blobs (digest);

CREATE INDEX members_by_avatar ON members (avatar);

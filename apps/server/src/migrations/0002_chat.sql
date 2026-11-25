CREATE TABLE channels (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('text')),
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

INSERT INTO channels (name, kind, position, created_at) VALUES ('general', 'text', 0, unixepoch());

-- AUTOINCREMENT: ids are cursors for history, read state and reconnects, so
-- the id of a deleted newest message must never be handed out again.
CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id INTEGER NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    author_id INTEGER REFERENCES members (id) ON DELETE SET NULL,
    content TEXT NOT NULL,
    -- No foreign key: a reply keeps pointing at a message deleted later.
    reply_to INTEGER,
    created_at INTEGER NOT NULL,
    edited_at INTEGER
) STRICT;

CREATE INDEX messages_channel ON messages (channel_id, id);

CREATE TABLE mentions (
    member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
    message_id INTEGER NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    channel_id INTEGER NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    PRIMARY KEY (member_id, channel_id, message_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX mentions_message ON mentions (message_id);

CREATE TABLE reactions (
    message_id INTEGER NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, emoji, member_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE read_states (
    member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
    channel_id INTEGER NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    last_read_id INTEGER NOT NULL,
    PRIMARY KEY (member_id, channel_id)
) STRICT, WITHOUT ROWID;

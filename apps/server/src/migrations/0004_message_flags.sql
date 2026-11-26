-- Silent messages notify nobody (chat.md §3).
ALTER TABLE messages ADD COLUMN silent INTEGER NOT NULL DEFAULT 0 CHECK (silent IN (0, 1));

-- The replied-to author a reply mentions, so that an edit, which records the
-- mentions in the content again, keeps this one.
ALTER TABLE messages ADD COLUMN reply_mention_id INTEGER REFERENCES members (id) ON DELETE SET NULL;

-- New members (chat.md §1): someone who joins through an invitation that needs
-- approval has the role `newMember` until a moderator makes them a member.
-- Migration 7 already allows that role in `members` and `invitations`, so
-- neither table is rebuilt here and `members` keeps its AUTOINCREMENT counter.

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

-- The server password (ADR 0035, joining.md §4): one row. `password_hash` is
-- an Argon2id PHC string, NULL when no password is set. `password_role` is
-- the role people who join with the password get. Archives carry this table
-- like any other; they are always encrypted.
CREATE TABLE server_secrets (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT,
    password_role TEXT NOT NULL DEFAULT 'newMember'
        CHECK (password_role IN ('member', 'newMember')),
    password_changed_at INTEGER
) STRICT;

INSERT INTO server_secrets (id) VALUES (1);

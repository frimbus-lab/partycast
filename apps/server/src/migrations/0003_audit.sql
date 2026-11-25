-- Who changed what, for administrators. Rows are never updated.
CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    -- NULL: the host, from the command line.
    actor_id INTEGER REFERENCES members (id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    target_id INTEGER,
    detail TEXT
) STRICT;

//! Migration 11 (devices) against a database the previous schema made.

use super::*;

/// The schema before devices.
const BEFORE_DEVICES: usize = 10;

/// A community at schema 10: two members, Ana with two keys added out of
/// alphabetical order, live sessions, and a ban.
fn community_before_devices(dir: &Path) {
    at_schema(dir, BEFORE_DEVICES);
    let connection = Connection::open(dir.join(FILE_NAME)).unwrap();
    connection
        .execute_batch(
            "INSERT INTO members (nickname, role, joined_at) VALUES
                ('Ana', 'owner', 1), ('Bia', 'member', 2);
             INSERT INTO member_keys (public_key, member_id, added_at) VALUES
                ('ed25519:zz', 1, 1), ('ed25519:bb', 2, 2), ('ed25519:aa', 1, 3);
             INSERT INTO sessions (token_hash, public_key, created_at, expires_at) VALUES
                (x'01', 'ed25519:zz', 1, 99), (x'02', 'ed25519:aa', 3, 99);
             INSERT INTO bans (member_id, nickname, role, banned_by, banned_at)
                VALUES (7, 'Caio', 'member', 1, 4);
             INSERT INTO banned_keys (public_key, ban_id) VALUES ('ed25519:cc', 1);",
        )
        .unwrap();
}

fn rows<T: rusqlite::types::FromSql>(connection: &Connection, query: &str) -> Vec<T> {
    let mut statement = connection.prepare(query).unwrap();
    statement
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn existing_keys_become_devices_in_their_order_with_nothing_recorded() {
    let dir = tempfile::tempdir().unwrap();
    community_before_devices(dir.path());
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    let keys: Vec<String> = rows(
        &connection,
        "SELECT id || ' ' || public_key || ' ' || member_id || ' ' || \
         coalesce(label, '-') || ' ' || enrolled_via FROM member_keys ORDER BY id",
    );
    assert_eq!(
        keys,
        [
            "1 ed25519:zz 1 - unknown",
            "2 ed25519:bb 2 - unknown",
            "3 ed25519:aa 1 - unknown",
        ]
    );
    let unseen: Vec<Option<i64>> = rows(&connection, "SELECT last_seen_at FROM member_keys");
    assert_eq!(unseen, [None, None, None]);
    let added_by: Vec<Option<i64>> = rows(&connection, "SELECT added_by FROM member_keys");
    assert_eq!(added_by, [None, None, None]);
    let banned: Vec<String> = rows(&connection, "SELECT public_key FROM banned_keys");
    assert_eq!(banned, ["ed25519:cc"]);
}

#[test]
fn sessions_survive_and_still_end_with_their_key() {
    let dir = tempfile::tempdir().unwrap();
    community_before_devices(dir.path());
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    let sessions: Vec<String> = rows(&connection, "SELECT public_key FROM sessions ORDER BY 1");
    assert_eq!(sessions, ["ed25519:aa", "ed25519:zz"]);
    connection
        .execute(
            "DELETE FROM member_keys WHERE public_key = 'ed25519:aa'",
            [],
        )
        .unwrap();
    let left: Vec<String> = rows(&connection, "SELECT public_key FROM sessions");
    assert_eq!(left, ["ed25519:zz"], "a key's sessions go with it");
    let orphan = "INSERT INTO sessions (token_hash, public_key, created_at, expires_at) \
                  VALUES (x'03', 'ed25519:nobody', 1, 99)";
    assert!(connection.execute(orphan, []).is_err());
}

#[test]
fn key_ids_are_never_handed_out_again() {
    let dir = tempfile::tempdir().unwrap();
    community_before_devices(dir.path());
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    connection
        .execute("DELETE FROM member_keys WHERE id = 3", [])
        .unwrap();
    let id: i64 = connection
        .query_row(
            "INSERT INTO member_keys (public_key, member_id, added_at) \
             VALUES ('ed25519:new', 2, 5) RETURNING id",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(id, 4);
}

#[test]
fn the_new_tables_follow_their_member_and_key() {
    let dir = tempfile::tempdir().unwrap();
    community_before_devices(dir.path());
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    connection
        .execute_batch(
            "INSERT INTO revoked_keys (public_key, member_id, key_id, revoked_at, revoked_by)
                VALUES ('ed25519:old', 1, 9, 5, 1);
             INSERT INTO device_invitations (code_hash, member_id, kind, created_at, expires_at)
                VALUES (x'aa', 1, 'device', 5, 6);
             INSERT INTO recovery (member_id, pending_action, pending_commitment, pending_at)
                VALUES (1, 'set', x'bb', 5);
             INSERT INTO inbox (member_id, to_key, from_key, sealed, created_at, expires_at)
                VALUES (1, 3, 1, x'cc', 5, 6), (1, 1, 3, x'dd', 5, 6);",
        )
        .unwrap();
    connection
        .execute("DELETE FROM member_keys WHERE id = 3", [])
        .unwrap();
    let inbox: Vec<i64> = rows(&connection, "SELECT to_key FROM inbox");
    assert_eq!(inbox, [1], "a key's waiting messages go with it");
    connection
        .execute("DELETE FROM members WHERE id = 1", [])
        .unwrap();
    for table in ["revoked_keys", "device_invitations", "recovery", "inbox"] {
        let count: Vec<i64> = rows(&connection, &format!("SELECT count(*) FROM {table}"));
        assert_eq!(count, [0], "{table} goes with the member");
    }
}

#[test]
fn the_new_tables_refuse_what_the_specification_does_not_allow() {
    let connection = in_memory();
    connection
        .execute(
            "INSERT INTO members (nickname, role, joined_at) VALUES ('Ana', 'owner', 1)",
            [],
        )
        .unwrap();
    for refused in [
        "INSERT INTO device_invitations (code_hash, member_id, kind, created_at, expires_at) \
         VALUES (x'aa', 1, 'invite', 5, 6)",
        "INSERT INTO recovery (member_id, pending_action) VALUES (1, 'approve')",
        "INSERT INTO inbox (member_id, to_key, from_key, sealed, created_at, expires_at) \
         VALUES (1, 42, 1, x'cc', 5, 6)",
        "INSERT INTO revoked_keys (public_key, member_id, key_id, revoked_at) \
         VALUES ('ed25519:x', 42, 1, 5)",
    ] {
        assert!(connection.execute(refused, []).is_err(), "{refused}");
    }
    for action in ["set", "replace", "remove"] {
        connection
            .execute(
                "INSERT OR REPLACE INTO recovery (member_id, pending_action) VALUES (1, ?1)",
                [action],
            )
            .unwrap();
    }
}

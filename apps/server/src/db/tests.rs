use super::*;

#[test]
fn reopening_keeps_data_and_schema() {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    connection
        .execute(
            "INSERT INTO members (nickname, role, joined_at) VALUES ('Ana', 'owner', 1)",
            [],
        )
        .unwrap();
    drop(connection);
    drop(db);
    let db = Database::open(dir.path()).unwrap();
    let count: i64 = db
        .connection
        .lock()
        .unwrap()
        .query_row("SELECT count(*) FROM members", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 1);
}

#[cfg(unix)]
fn mode(path: &Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).unwrap().permissions().mode() & 0o777
}

#[cfg(unix)]
#[test]
fn the_database_and_its_log_are_private_to_their_owner() {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(dir.path()).unwrap();
    for name in ["partycast.db", "partycast.db-wal", "partycast.db-shm"] {
        assert_eq!(mode(&dir.path().join(name)), 0o600, "{name}");
    }
    drop(db);
}

#[cfg(unix)]
#[test]
fn an_existing_database_becomes_private_and_keeps_its_data() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    drop(Database::open(dir.path()).unwrap());
    let path = dir.path().join(FILE_NAME);
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
    let db = Database::open(dir.path()).unwrap();
    assert_eq!(mode(&path), 0o600);
    let version: u32 = db
        .connection
        .lock()
        .unwrap()
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap();
    assert_eq!(usize::try_from(version).unwrap(), MIGRATIONS.len());
}

#[test]
fn a_newer_schema_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    drop(Database::open(dir.path()).unwrap());
    let connection = Connection::open(dir.path().join("partycast.db")).unwrap();
    connection
        .pragma_update(
            None,
            "user_version",
            u32::try_from(MIGRATIONS.len() + 1).unwrap(),
        )
        .unwrap();
    drop(connection);
    let error = Database::open(dir.path()).unwrap_err();
    assert!(error.to_string().contains("newer"), "{error}");
    assert!(error.to_string().contains("pre-migration"), "{error}");
}

#[test]
fn commands_other_than_serve_never_create_or_migrate() {
    let dir = tempfile::tempdir().unwrap();
    assert!(needs_migrating(dir.path()).unwrap());
    let missing = Database::open_existing(dir.path()).unwrap_err();
    assert!(missing.to_string().contains("does not exist"), "{missing}");
    at_schema(dir.path(), MIGRATIONS.len() - 1);
    assert!(needs_migrating(dir.path()).unwrap());
    let older = Database::open_existing(dir.path()).unwrap_err();
    assert!(older.to_string().contains("start the server"), "{older}");
    assert_eq!(
        stored_schema_version(dir.path()).unwrap(),
        Some(schema_version() - 1)
    );
    drop(Database::open(dir.path()).unwrap());
    assert!(!needs_migrating(dir.path()).unwrap());
    drop(Database::open_existing(dir.path()).unwrap());
}

/// A database at schema `version`, as an older server left it, with `rows`.
fn old_database(dir: &Path, version: usize, rows: &str) {
    let connection = Connection::open(dir.join(FILE_NAME)).unwrap();
    configure(&connection).unwrap();
    for migration in &MIGRATIONS[..version] {
        connection.execute_batch(migration).unwrap();
    }
    connection
        .pragma_update(None, "user_version", version)
        .unwrap();
    connection.execute_batch(rows).unwrap();
}

/// The voice migration rebuilds `channels`; rows that refer to channels
/// must survive it, and foreign keys apply again afterwards.
#[test]
fn rebuilding_channels_keeps_their_messages() {
    let dir = tempfile::tempdir().unwrap();
    let rows = "INSERT INTO members (nickname, role, joined_at) VALUES ('Ana', 'owner', 1);
                INSERT INTO messages (channel_id, author_id, content, created_at)
                    VALUES (1, 1, 'oi', 1);
                INSERT INTO read_states VALUES (1, 1, 1);";
    old_database(dir.path(), 4, rows);
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    let count = |table: &str| -> i64 {
        let query = format!("SELECT count(*) FROM {table}");
        connection.query_row(&query, [], |row| row.get(0)).unwrap()
    };
    assert_eq!((count("messages"), count("read_states")), (1, 1));
    let voice =
        "INSERT INTO channels (name, kind, position, created_at) VALUES ('Sala', 'voice', 1, 1)";
    connection.execute(voice, []).unwrap();
    let orphan = "INSERT INTO messages (channel_id, content, created_at) VALUES (99, 'x', 1)";
    assert!(connection.execute(orphan, []).is_err());
}

/// Servers upgrade from schema 5 with members and messages; they keep
/// them, and members start without a picture.
#[test]
fn adding_profiles_keeps_members_and_gives_them_no_picture() {
    let dir = tempfile::tempdir().unwrap();
    let rows = "INSERT INTO members (nickname, role, joined_at) VALUES ('Ana', 'owner', 1);
                INSERT INTO members (nickname, role, joined_at) VALUES ('Bia', 'member', 2);
                INSERT INTO messages (channel_id, author_id, content, created_at)
                    VALUES (1, 2, 'oi', 3);";
    old_database(dir.path(), 5, rows);
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    let avatars: Vec<Option<String>> = connection
        .prepare("SELECT avatar FROM members ORDER BY id")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(avatars, [None, None]);
    let messages: i64 = connection
        .query_row("SELECT count(*) FROM messages", [], |row| row.get(0))
        .unwrap();
    assert_eq!(messages, 1);
    let digest = "a".repeat(64);
    let other_kind = "INSERT INTO blobs (digest, kind, media_type, size, created_at) \
                      VALUES (?1, 'attachment', 'image/png', 1, 1)";
    assert!(connection.execute(other_kind, [&digest]).is_err());
    let unknown = "UPDATE members SET avatar = ?1 WHERE id = 1";
    assert!(connection.execute(unknown, [&digest]).is_err());
}

/// Opening an up-to-date database only reads it: a row that breaks a
/// foreign key, written while they were off, does not stop the server.
#[test]
fn an_up_to_date_database_is_not_checked_again() {
    let dir = tempfile::tempdir().unwrap();
    drop(Database::open(dir.path()).unwrap());
    let connection = Connection::open(dir.path().join(FILE_NAME)).unwrap();
    connection
        .execute_batch(
            "PRAGMA foreign_keys = OFF;
             INSERT INTO messages (channel_id, content, created_at) VALUES (99, 'x', 1);",
        )
        .unwrap();
    drop(connection);
    assert!(Database::open(dir.path()).is_ok());
}

/// As `import` locks the database it replaces; the probe waits out its busy
/// timeout first.
#[test]
fn a_database_an_import_holds_is_reported_as_such() {
    let dir = tempfile::tempdir().unwrap();
    drop(Database::open(dir.path()).unwrap());
    let import = Connection::open(dir.path().join(FILE_NAME)).unwrap();
    import
        .execute_batch("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;")
        .unwrap();
    let error = stored_schema_version(dir.path()).unwrap_err();
    assert!(
        error.to_string().contains("an import is running"),
        "{error}"
    );
}

fn nicknames_and_roles(connection: &Connection) -> Vec<(String, String)> {
    let mut statement = connection
        .prepare("SELECT nickname, role FROM members ORDER BY id")
        .unwrap();
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Schema 6 is what release 0.1.0 wrote.
const RELEASE_0_1_0: usize = 6;

/// A 0.1.0 community: an owner, two members who share a nickname (allowed
/// then), a message and a picture.
fn community_from_0_1_0(dir: &Path) {
    at_schema(dir, RELEASE_0_1_0);
    let connection = Connection::open(dir.join(FILE_NAME)).unwrap();
    connection
        .execute_batch(
            "INSERT INTO blobs (digest, kind, media_type, size, created_at) \
                VALUES ('a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1', \
                'avatar', 'image/png', 10, 1);
             INSERT INTO members (nickname, role, joined_at, avatar) VALUES
                ('Owner', 'owner', 1, NULL),
                ('granwithlasers', 'member', 2, \
                 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1'),
                ('granwithlasers', 'moderator', 3, NULL);
             INSERT INTO messages (channel_id, author_id, content, created_at)
                VALUES (1, 2, 'hello', 4);",
        )
        .unwrap();
}

#[test]
fn upgrading_a_0_1_0_database_keeps_every_member_as_they_were() {
    let dir = tempfile::tempdir().unwrap();
    community_from_0_1_0(dir.path());
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    let members = nicknames_and_roles(&connection);
    let expected = [
        ("Owner", "owner"),
        ("granwithlasers", "member"),
        ("granwithlasers", "moderator"),
    ];
    let expected: Vec<_> = expected
        .iter()
        .map(|&(n, r)| (n.to_owned(), r.to_owned()))
        .collect();
    assert_eq!(members, expected, "duplicate nicknames stay");
    let icon: Option<String> = connection
        .query_row("SELECT icon FROM server_profile", [], |row| row.get(0))
        .unwrap();
    assert_eq!(icon, None);
    let bans: i64 = connection
        .query_row("SELECT count(*) FROM bans", [], |row| row.get(0))
        .unwrap();
    assert_eq!(bans, 0);
    let version: usize = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap();
    assert_eq!(version, MIGRATIONS.len());
}

#[test]
fn a_deleted_members_id_is_never_handed_out_again() {
    let dir = tempfile::tempdir().unwrap();
    community_from_0_1_0(dir.path());
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    let author: i64 = connection
        .query_row("SELECT author_id FROM messages", [], |row| row.get(0))
        .unwrap();
    assert_eq!(author, 2, "messages keep their authors across the rebuild");
    connection
        .execute("DELETE FROM members WHERE id = 3", [])
        .unwrap();
    let id: i64 = connection
        .query_row(
            "INSERT INTO members (nickname, role, joined_at) VALUES ('New', 'member', 5) \
             RETURNING id",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(id, 4);
}

/// An id freed under migration 7 stays used after later migrations: none
/// rebuilds `members` and resets its AUTOINCREMENT counter.
#[test]
fn ids_freed_before_a_later_migration_are_not_handed_out_again() {
    let dir = tempfile::tempdir().unwrap();
    old_database(
        dir.path(),
        7,
        "INSERT INTO members (nickname, role, joined_at) VALUES ('A', 'owner', 1), ('B', 'member', 2);
         DELETE FROM members WHERE id = 2;",
    );
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    let id: i64 = connection
        .query_row(
            "INSERT INTO members (nickname, role, joined_at) VALUES ('C', 'member', 3) \
             RETURNING id",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(id, 3);
}

#[test]
fn upgrading_gives_a_0_1_0_community_a_welcome_channel_at_the_top() {
    let dir = tempfile::tempdir().unwrap();
    community_from_0_1_0(dir.path());
    let db = Database::open(dir.path()).unwrap();
    let connection = db.connection.lock().unwrap();
    let mut statement = connection
        .prepare("SELECT id, name, position FROM channels ORDER BY position")
        .unwrap();
    let channels: Vec<(i64, String, i64)> = statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        channels,
        [(2, "welcome".to_owned(), 0), (1, "general".to_owned(), 1)]
    );
    let welcome: Option<i64> = connection
        .query_row("SELECT welcome_channel_id FROM server_profile", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(welcome, Some(2), "the new channel is the welcome channel");
}

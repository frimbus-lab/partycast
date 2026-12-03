//! Archives carry the device and recovery tables unchanged (data.md §3).

use partycast_protocol::Role;
use partycast_server::archive;
use rusqlite::Connection;

mod common;

use common::Server;
use common::archive::passphrase;

/// Every row of `table` in the database of `data_dir`, as text.
fn rows(data_dir: &std::path::Path, table: &str) -> Vec<String> {
    let connection = Connection::open(data_dir.join("partycast.db")).unwrap();
    let mut statement = connection
        .prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))
        .unwrap();
    let columns = statement.column_count();
    statement
        .query_map([], |row| {
            let values: Vec<String> = (0..columns)
                .map(|index| format!("{:?}", row.get_ref(index).unwrap()))
                .collect();
            Ok(values.join("|"))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

const TABLES: [&str; 5] = [
    "member_keys",
    "revoked_keys",
    "device_invitations",
    "recovery",
    "inbox",
];

/// Rows in the tables later releases use, written as they will write them.
fn fill_later_tables(server: &Server, member_id: u64, key_id: u64) {
    let connection = Connection::open(server.dir.path().join("partycast.db")).unwrap();
    connection
        .execute_batch(&format!(
            "INSERT INTO device_invitations (code_hash, member_id, kind, created_at, expires_at)
                VALUES (x'aa', {member_id}, 'device', 1, 2);
             INSERT INTO recovery (member_id, commitment, created_at)
                VALUES ({member_id}, x'bb', 1);
             INSERT INTO inbox (member_id, to_key, from_key, sealed, created_at, expires_at)
                VALUES ({member_id}, {key_id}, 1, x'cc', 1, 2);"
        ))
        .unwrap();
}

#[tokio::test]
async fn devices_revoked_keys_and_recovery_survive_export_and_import() {
    let server = Server::new();
    let ana = server.new_member_with_device(Role::Owner).await;
    let phone = server.link_device(&ana.client).await;
    let tablet = server.link_device(&ana.client).await;
    server
        .revoke(&ana, server.key_id(&phone.client).await)
        .await;
    let tablet_id = server.key_id(&tablet.client).await;
    fill_later_tables(&server, ana.client.id, tablet_id);
    let work = tempfile::tempdir().unwrap();
    let file = work.path().join("archive.tar.zst.age");
    let manifest = archive::export(server.dir.path(), &file, &passphrase()).unwrap();
    for table in TABLES {
        assert!(manifest.records.contains_key(table), "{table} is counted");
    }
    assert_eq!(manifest.records["revoked_keys"], 1);
    let imported = work.path().join("imported");
    archive::import(&imported, &file, &passphrase(), false).unwrap();
    for table in TABLES {
        assert_eq!(
            rows(&imported, table),
            rows(server.dir.path(), table),
            "{table}"
        );
    }
}

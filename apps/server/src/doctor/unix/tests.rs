use std::os::unix::fs::PermissionsExt;

use super::*;
use crate::doctor::report::Status;

fn chmod(path: &Path, mode: u32) {
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
}

#[test]
fn owner_only_data_passes_and_exposed_data_fails() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    crate::db::Database::open(&data).unwrap();
    crate::keys::load_or_create(&data).unwrap();
    assert_eq!(
        permissions(&data).status,
        Status::Pass,
        "{:?}",
        permissions(&data)
    );
    chmod(&data.join("keys/server.key"), 0o644);
    let finding = permissions(&data);
    assert_eq!(finding.status, Status::Fail);
    assert!(
        finding.message.contains("server.key") && finding.message.contains("0644"),
        "{finding:?}"
    );
    assert!(finding.fix.unwrap().contains("chmod -R go-rwx"));
}

#[test]
fn measures_free_space() {
    assert_eq!(disk(Path::new("/")).check, "disk");
    assert_eq!(
        disk(Path::new("/no/such/partycast/dir")).status,
        Status::Skip
    );
}

#[test]
fn as_root_the_database_is_read_by_its_owner() {
    let dir = tempfile::tempdir().unwrap();
    crate::db::Database::open(dir.path()).unwrap();
    let host = crate::hosting::fake::FakeHost::default();
    assert_eq!(database(dir.path(), None, &host).status, Status::Pass);
}

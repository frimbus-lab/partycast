use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::time::Duration;

use super::*;
use crate::doctor::report::Status;
use crate::hosting::fake::FakeHost;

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
fn an_intact_database_passes() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(database(dir.path()).status, Status::Warn, "no database yet");
    crate::db::Database::open(dir.path()).unwrap();
    let finding = database(dir.path());
    assert_eq!(finding.status, Status::Pass, "{finding:?}");
    assert!(
        finding
            .message
            .contains(&crate::db::schema_version().to_string())
    );
}

#[test]
fn schema_versions_and_damage() {
    assert_eq!(judge_database("ok", 8, 8).status, Status::Pass);
    assert_eq!(judge_database("ok", 7, 8).status, Status::Warn);
    assert_eq!(judge_database("ok", 9, 8).status, Status::Fail);
    let damaged = judge_database("*** in database main ***\nPage 5: never used", 8, 8);
    assert_eq!(damaged.status, Status::Fail);
    assert!(damaged.message.contains("in database main"));
}

#[test]
fn disk_thresholds() {
    const GIB: u64 = 1 << 30;
    assert_eq!(judge_disk(GIB / 4, 20 * GIB).status, Status::Fail);
    assert_eq!(judge_disk(GIB, 20 * GIB).status, Status::Warn);
    assert_eq!(
        judge_disk(3 * GIB, 100 * GIB).status,
        Status::Warn,
        "under a tenth"
    );
    assert_eq!(judge_disk(10 * GIB, 20 * GIB).status, Status::Pass);
    assert_eq!(disk(Path::new("/")).check, "disk");
}

#[test]
fn backups_need_a_passphrase_and_recent_files() {
    let dir = tempfile::tempdir().unwrap();
    let config = BackupConfig::default();
    let now = SystemTime::now();
    assert_eq!(
        backups(dir.path(), &config, false, now).status,
        Status::Warn
    );
    assert_eq!(
        backups(dir.path(), &config, true, now).status,
        Status::Warn,
        "none yet"
    );
    let backups_dir = dir.path().join("backups");
    std::fs::create_dir_all(&backups_dir).unwrap();
    std::fs::write(
        backups_dir.join(crate::backup::file_name(1_700_000_000)),
        b"x",
    )
    .unwrap();
    let now = SystemTime::now() + Duration::from_secs(1);
    assert_eq!(backups(dir.path(), &config, true, now).status, Status::Pass);
    let later = now + Duration::from_hours(72);
    assert_eq!(
        backups(dir.path(), &config, true, later).status,
        Status::Warn,
        "stale"
    );
}

#[test]
fn the_clock_as_systemd_sees_it() {
    let command = "timedatectl show --property=NTPSynchronized --value";
    assert_eq!(
        clock(&FakeHost::root_with(&[]).answer(command, "yes\n")).status,
        Status::Pass
    );
    assert_eq!(
        clock(&FakeHost::root_with(&[]).answer(command, "no\n")).status,
        Status::Warn
    );
    assert_eq!(
        clock(&FakeHost::root_with(&[]).fail(command, "")).status,
        Status::Skip
    );
}

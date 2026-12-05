use std::time::Duration;

use tokio::sync::mpsc::UnboundedReceiver;

use super::*;

fn passphrase() -> Passphrase {
    Passphrase::new("throwaway-test-passphrase".into())
        .unwrap()
        .with_work_factor(2)
}

/// A data directory with a server key and a database.
fn server_dir() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    crate::keys::load_or_create(dir.path()).unwrap();
    drop(crate::db::Database::open(dir.path()).unwrap());
    dir
}

fn every(interval: Duration, keep: u32) -> BackupConfig {
    BackupConfig {
        interval: Interval(Some(interval)),
        keep: keep.try_into().unwrap(),
        dir: None,
        passphrase_file: None,
    }
}

/// Each scheduled backup's outcome, as the schedule reports it.
type Outcomes = UnboundedReceiver<Result<PathBuf, String>>;

/// Starts the schedule, with a receiver of each scheduled backup's outcome.
fn observed(data_dir: &Path, config: &BackupConfig) -> (JoinHandle<()>, Outcomes) {
    let (sender, outcomes) = tokio::sync::mpsc::unbounded_channel();
    let observe = move |outcome: &anyhow::Result<PathBuf>| {
        let outcome = outcome.as_ref().map_err(|error| format!("{error:#}"));
        sender.send(outcome.cloned()).ok();
    };
    let task = start_observed(data_dir, config, Some(passphrase()), observe).unwrap();
    (task, outcomes)
}

/// The next scheduled backup's outcome. It waits for the backup itself, not
/// for a deadline a slow disk could miss.
async fn next(outcomes: &mut Outcomes) -> Result<PathBuf, String> {
    outcomes.recv().await.expect("the schedule keeps running")
}

#[test]
fn names_are_utc_and_sort_by_time() {
    assert_eq!(file_name(0), "partycast-19700101T000000Z.tar.zst.age");
    assert_eq!(
        file_name(951_782_400),
        "partycast-20000229T000000Z.tar.zst.age"
    );
    assert_eq!(
        file_name(1_795_696_496),
        "partycast-20261126T123456Z.tar.zst.age"
    );
    assert_eq!(file_name(-1), "partycast-19691231T235959Z.tar.zst.age");
    assert!(file_name(1_000) < file_name(1_000_000));
    for time in [0, 1_795_696_496, 4_102_444_800] {
        assert!(is_backup_name(&file_name(time)), "{time}");
    }
    for name in [
        "partycast-2026.tar.zst.age",
        "partycast-20261126T173456Z.tar.zst",
        "partycast-20261126X173456Z.tar.zst.age",
        "other-20261126T173456Z.tar.zst.age",
        ".partycast-x.partial",
    ] {
        assert!(!is_backup_name(name), "{name}");
    }
}

#[test]
fn pruning_keeps_the_newest_and_ignores_other_files() {
    let dir = tempfile::tempdir().unwrap();
    for time in [3, 1, 4, 2] {
        fs::write(dir.path().join(file_name(time)), "").unwrap();
    }
    fs::write(dir.path().join("notes.txt"), "").unwrap();
    let newest = dir.path().join(file_name(4));
    let removed = prune(dir.path(), 2, &newest).unwrap();
    assert_eq!(
        removed,
        [dir.path().join(file_name(1)), dir.path().join(file_name(2))]
    );
    assert_eq!(
        list(dir.path()).unwrap(),
        [dir.path().join(file_name(3)), dir.path().join(file_name(4))]
    );
    assert!(dir.path().join("notes.txt").exists());
    assert_eq!(prune(dir.path(), 5, &newest).unwrap(), [] as [PathBuf; 0]);
}

#[test]
fn pruning_never_deletes_the_backup_just_written() {
    let dir = tempfile::tempdir().unwrap();
    for time in [100, 200, 300] {
        fs::write(dir.path().join(file_name(time)), "").unwrap();
    }
    // The clock went back: the new backup sorts first.
    let written = dir.path().join(file_name(50));
    fs::write(&written, "").unwrap();
    prune(dir.path(), 2, &written).unwrap();
    assert_eq!(
        list(dir.path()).unwrap(),
        [written, dir.path().join(file_name(300))]
    );
}

#[test]
fn stale_temporary_files_are_removed_and_fresh_ones_kept() {
    let dir = tempfile::tempdir().unwrap();
    let stale = dir.path().join(".partycast-old.partial");
    let fresh = dir.path().join(".partycast-new.partial");
    let other = dir.path().join("keep.partial");
    for path in [&stale, &fresh, &other] {
        fs::write(path, "").unwrap();
    }
    let old = SystemTime::now() - STALE_AFTER - Duration::from_secs(60);
    for path in [&stale, &other] {
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(old)
            .unwrap();
    }
    remove_stale(dir.path(), |name| {
        name.starts_with(".partycast-") && name.ends_with(".partial")
    });
    assert!(!stale.exists());
    assert!(fresh.exists());
    assert!(other.exists());
}

#[test]
fn run_once_writes_an_owner_only_archive_and_prunes() {
    let data = server_dir();
    let config = every(Duration::from_secs(60), 1);
    let old = config.dir(data.path()).join(file_name(0));
    fs::create_dir_all(old.parent().unwrap()).unwrap();
    fs::write(&old, "").unwrap();
    let path = run_once(data.path(), &config, &passphrase()).unwrap();
    assert_eq!(
        list(&config.dir(data.path())).unwrap(),
        std::slice::from_ref(&path)
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
}

// The schedule's clock is paused: its waits pass as soon as nothing else is
// left to run, while each backup takes the real time it needs.
#[tokio::test(start_paused = true)]
async fn the_schedule_writes_backups_and_applies_retention() {
    let data = server_dir();
    let config = every(Duration::from_hours(1), 2);
    let dir = config.dir(data.path());
    // Older backups for the first scheduled one to prune. Names have
    // one-second resolution, so waiting for backups of its own to pile up
    // would tie the test to the wall clock.
    create_private_dir(&dir).unwrap();
    let older: Vec<PathBuf> = [0, 60, 120]
        .iter()
        .map(|&time| dir.join(file_name(time)))
        .collect();
    for path in &older {
        fs::write(path, "").unwrap();
    }
    let (task, mut outcomes) = observed(data.path(), &config);
    // Written, then pruned to the newest older backup and the new one. The
    // next backup cannot start before this test awaits again.
    let first = next(&mut outcomes).await.unwrap();
    assert_eq!(list(&dir).unwrap(), [older[2].clone(), first.clone()]);
    // The schedule goes on: a backup removed is written again.
    fs::remove_file(&first).unwrap();
    let second = next(&mut outcomes).await.unwrap();
    assert_eq!(list(&dir).unwrap(), [older[2].clone(), second]);
    task.abort();
}

#[tokio::test(start_paused = true)]
async fn failures_are_logged_and_retried() {
    let empty = tempfile::tempdir().unwrap();
    let config = every(Duration::from_hours(1), 2);
    let (task, mut outcomes) = observed(empty.path(), &config);
    // An empty directory has no database to back up; the schedule goes on.
    for _ in 0..2 {
        next(&mut outcomes).await.unwrap_err();
    }
    assert!(
        !task.is_finished(),
        "a failed backup must not end the schedule"
    );
    task.abort();
    assert_eq!(list(&config.dir(empty.path())).unwrap(), [] as [PathBuf; 0]);
}

#[tokio::test]
async fn no_passphrase_or_off_means_no_schedule() {
    let data = server_dir();
    assert!(start(data.path(), &BackupConfig::default(), None).is_none());
    let off = BackupConfig {
        interval: Interval(None),
        ..BackupConfig::default()
    };
    assert!(start(data.path(), &off, Some(passphrase())).is_none());
}

#[test]
fn the_first_backup_waits_for_the_interval_after_the_newest() {
    let dir = tempfile::tempdir().unwrap();
    assert!(since_newest(dir.path()).is_none());
    fs::write(dir.path().join(file_name(0)), "").unwrap();
    assert!(since_newest(dir.path()).unwrap() < Duration::from_secs(5));
}

use std::os::unix::fs::PermissionsExt;

use super::*;

/// A stand-in release: a script that reports `version` and records the
/// commands it is given in `log`.
fn release(path: &Path, version: &str, log: &Path) {
    let script = format!(
        "#!/bin/sh\nif [ \"$1\" = --version ]; then echo 'partycast-server {version}'; exit 0; fi\n\
         echo \"{version} $*\" >> '{}'\n",
        log.display()
    );
    std::fs::write(path, script).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

struct Installed {
    dir: tempfile::TempDir,
    executable: PathBuf,
    backups: PathBuf,
    log: PathBuf,
}

/// 1.1.0 installed by `self-update`, with 1.0.0 kept as `.previous`.
fn installed() -> Installed {
    let dir = tempfile::tempdir().unwrap();
    let executable = dir.path().join("partycast-server");
    let log = dir.path().join("log");
    release(&previous_path(&executable), "1.0.0", &log);
    release(&executable, "1.1.0", &log);
    let backups = dir.path().join("backups");
    std::fs::create_dir_all(&backups).unwrap();
    Installed {
        dir,
        executable,
        backups,
        log,
    }
}

fn backup(dir: &Path, name: &str) -> PathBuf {
    let path = dir.join(name);
    std::fs::write(&path, b"archive").unwrap();
    path
}

#[test]
fn swaps_back_without_a_migration() {
    let installed = installed();
    // An older pre-migration backup, from an earlier upgrade: not this one's.
    let old = backup(
        &installed.backups,
        "partycast-20200101T000000Z-pre-migration-6-to-7.tar.zst.age",
    );
    let file = std::fs::File::options().write(true).open(&old).unwrap();
    file.set_modified(std::time::SystemTime::UNIX_EPOCH)
        .unwrap();
    let plan = plan(&installed.executable, &installed.backups).unwrap();
    assert_eq!(
        (plan.from.to_string(), plan.to.to_string()),
        ("1.1.0".into(), "1.0.0".into())
    );
    assert_eq!(plan.restore, None);
    assert!(plan.describe().contains("No migration"));
    plan.execute(installed.dir.path(), None, None).unwrap();
    assert_eq!(
        reported_version(&installed.executable)
            .unwrap()
            .unwrap()
            .to_string(),
        "1.0.0"
    );
    assert!(rolled_back_path(&installed.executable).exists());
    assert!(!previous_path(&installed.executable).exists());
    assert_eq!(
        std::fs::read_to_string(&installed.log).unwrap(),
        "1.0.0 fingerprint\n"
    );
}

#[test]
fn restores_the_backup_the_newer_release_took() {
    let installed = installed();
    let taken = backup(
        &installed.backups,
        "partycast-20991231T000000Z-pre-migration-8-to-9.tar.zst.age",
    );
    let plan = plan(&installed.executable, &installed.backups).unwrap();
    assert_eq!(plan.restore.as_ref(), Some(&taken));
    let config = installed.dir.path().join("partycast.toml");
    plan.execute(
        installed.dir.path(),
        Some(&config),
        Some(Path::new("/etc/partycast/backup-passphrase")),
    )
    .unwrap();
    let log = std::fs::read_to_string(&installed.log).unwrap();
    let expected = format!(
        "1.0.0 --config {0} fingerprint\n1.0.0 --config {0} import {1} --replace\n",
        config.display(),
        taken.display()
    );
    assert_eq!(log, expected);
}

#[test]
fn changes_nothing_when_the_older_release_refuses() {
    let installed = installed();
    let plan = plan(&installed.executable, &installed.backups).unwrap();
    let mut refusing = plan.clone();
    refusing.previous = installed.dir.path().join("refuses");
    std::fs::write(
        &refusing.previous,
        "#!/bin/sh\necho 'unknown field `tls`' >&2\nexit 1\n",
    )
    .unwrap();
    std::fs::set_permissions(&refusing.previous, std::fs::Permissions::from_mode(0o755)).unwrap();
    let error = refusing
        .execute(installed.dir.path(), None, None)
        .unwrap_err();
    assert!(error.to_string().contains("unknown field `tls`"), "{error}");
    assert_eq!(
        reported_version(&installed.executable)
            .unwrap()
            .unwrap()
            .to_string(),
        "1.1.0"
    );
}

#[test]
fn refuses_without_an_older_release() {
    let installed = installed();
    std::fs::remove_file(previous_path(&installed.executable)).unwrap();
    assert!(plan(&installed.executable, &installed.backups).is_err());
    release(
        &previous_path(&installed.executable),
        "1.2.0",
        &installed.log,
    );
    let error = plan(&installed.executable, &installed.backups).unwrap_err();
    assert!(error.to_string().contains("not older"), "{error}");
}

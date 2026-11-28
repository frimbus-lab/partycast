use super::*;
use crate::db::at_schema;

fn passphrase() -> Passphrase {
    Passphrase::new("throwaway-test-passphrase".into())
        .unwrap()
        .with_work_factor(2)
}

/// A data directory with a server key and a database at schema `version`.
fn server_at(version: usize) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    crate::keys::load_or_create(dir.path()).unwrap();
    at_schema(dir.path(), version);
    dir
}

fn schema(dir: &Path) -> u32 {
    db::stored_schema_version(dir).unwrap().unwrap()
}

fn files(dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn names_carry_both_schema_versions_and_escape_scheduled_retention() {
    let name = file_name(0, 5, 6);
    assert_eq!(
        name,
        "partycast-19700101T000000Z-pre-migration-5-to-6.tar.zst.age"
    );
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join(&name), b"").unwrap();
    assert_eq!(
        super::super::list(dir.path()).unwrap(),
        Vec::<PathBuf>::new()
    );
    assert_eq!(list(dir.path()).unwrap().len(), 1);
}

#[test]
fn an_older_schema_is_backed_up_before_it_is_migrated() {
    let dir = server_at(5);
    let config = BackupConfig::default();
    let database = open_database(dir.path(), &config, Some(&passphrase())).unwrap();
    drop(database);
    assert_eq!(schema(dir.path()), db::schema_version());
    let backups = files(&dir.path().join("backups"));
    assert_eq!(backups.len(), 1, "{backups:?}");
    let suffix = format!("-pre-migration-5-to-{}.tar.zst.age", db::schema_version());
    assert!(backups[0].ends_with(&suffix), "{backups:?}");
    let restored = tempfile::tempdir().unwrap();
    let archive = dir.path().join("backups").join(&backups[0]);
    let manifest = archive::import(
        &restored.path().join("data"),
        &archive,
        &passphrase(),
        false,
    );
    assert_eq!(manifest.unwrap().schema_version, 5);
}

/// Rolling back runs the previous release's `import` on this backup, so the
/// backup must be in an archive format that release reads: a release must
/// not raise `archive::FORMAT_VERSION` together with a schema migration
/// (ADR 0015). Raising it in a release without one means updating this.
#[test]
fn the_backup_keeps_the_archive_format_the_previous_release_reads() {
    let dir = server_at(5);
    let config = BackupConfig::default();
    let outcome = back_up_before_migrating(dir.path(), &config, Some(&passphrase())).unwrap();
    let Outcome::BackedUp(archive) = outcome else {
        panic!("no backup: {outcome:?}");
    };
    let restored = tempfile::tempdir().unwrap();
    let manifest = archive::import(
        &restored.path().join("data"),
        &archive,
        &passphrase(),
        false,
    );
    assert_eq!(manifest.unwrap().format_version, 1);
}

#[test]
fn a_migration_waits_for_no_one_and_never_shares_the_data() {
    let dir = server_at(5);
    let config = BackupConfig::default();
    let running = archive::lock_for_server(dir.path()).unwrap();
    let error = open_database(dir.path(), &config, Some(&passphrase())).unwrap_err();
    assert!(
        error.to_string().contains("stop the other server"),
        "{error:#}"
    );
    assert_eq!(schema(dir.path()), 5);
    assert_eq!(files(&dir.path().join("backups")), Vec::<String>::new());
    drop(running);
    let (lock, database) = open_database(dir.path(), &config, None).unwrap();
    assert_eq!(schema(dir.path()), db::schema_version());
    // Once migrated, the server shares the data directory again, as in a
    // rolling update to a release without a migration.
    let (next, _) = open_database(dir.path(), &config, None).unwrap();
    drop((lock, database, next));
}

#[test]
fn without_a_passphrase_the_migration_runs_unbacked() {
    let dir = server_at(5);
    let config = BackupConfig::default();
    let outcome = back_up_before_migrating(dir.path(), &config, None).unwrap();
    assert_eq!(outcome, Outcome::NotBackedUp);
    drop(open_database(dir.path(), &config, None).unwrap());
    assert_eq!(schema(dir.path()), db::schema_version());
    assert_eq!(files(&dir.path().join("backups")), Vec::<String>::new());
}

#[test]
fn a_failed_backup_leaves_the_database_unmigrated() {
    let dir = server_at(5);
    // The backup directory cannot be created: a file is in its way.
    let blocked = dir.path().join("blocked");
    std::fs::write(&blocked, b"not a directory").unwrap();
    let config = BackupConfig {
        dir: Some(blocked),
        ..BackupConfig::default()
    };
    let error = open_database(dir.path(), &config, Some(&passphrase())).unwrap_err();
    assert!(format!("{error:#}").contains("cannot create"), "{error:#}");
    assert_eq!(schema(dir.path()), 5);
}

#[test]
fn a_failed_export_leaves_the_database_unmigrated() {
    let dir = server_at(5);
    // Without the server key there is no archive to write.
    std::fs::remove_dir_all(dir.path().join("keys")).unwrap();
    let config = BackupConfig::default();
    let error = open_database(dir.path(), &config, Some(&passphrase())).unwrap_err();
    assert!(
        format!("{error:#}").contains("was not migrated"),
        "{error:#}"
    );
    assert_eq!(schema(dir.path()), 5);
}

#[test]
fn new_and_current_databases_need_no_backup() {
    let empty = tempfile::tempdir().unwrap();
    let config = BackupConfig::default();
    let outcome = back_up_before_migrating(empty.path(), &config, Some(&passphrase()));
    assert_eq!(outcome.unwrap(), Outcome::NothingToMigrate);
    let current = server_at(usize::try_from(db::schema_version()).unwrap());
    let outcome = back_up_before_migrating(current.path(), &config, Some(&passphrase()));
    assert_eq!(outcome.unwrap(), Outcome::NothingToMigrate);
    assert_eq!(files(&current.path().join("backups")), Vec::<String>::new());
}

#[test]
fn only_the_newest_pre_migration_backups_are_kept() {
    let dir = tempfile::tempdir().unwrap();
    let names: Vec<String> = (0..5).map(|day| file_name(day * 86_400, 1, 2)).collect();
    for name in &names {
        std::fs::write(dir.path().join(name), b"").unwrap();
    }
    let scheduled = super::super::file_name(0);
    std::fs::write(dir.path().join(&scheduled), b"").unwrap();
    let newest = dir.path().join(&names[4]);
    let removed = remove_oldest(list(dir.path()).unwrap(), KEEP, &newest).unwrap();
    assert_eq!(removed.len(), 2);
    let mut kept = names[2..].to_vec();
    kept.push(scheduled);
    kept.sort();
    assert_eq!(files(dir.path()), kept);
}

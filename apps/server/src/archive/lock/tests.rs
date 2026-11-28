use super::*;

fn message(result: anyhow::Result<impl std::fmt::Debug>) -> String {
    result.unwrap_err().to_string()
}

#[test]
fn a_migration_keeps_imports_and_other_servers_out() {
    let dir = tempfile::tempdir().unwrap();
    let migration = lock_for_migration(dir.path()).unwrap();
    assert!(message(ImportLock::acquire(dir.path())).contains("in use"));
    assert!(message(lock_for_server(dir.path())).contains("database migration"));
    assert!(message(lock_for_migration(dir.path())).contains("stop the other server"));
    // Shared again, it admits other servers, and still no import.
    let running = migration.share(dir.path()).unwrap();
    let other = lock_for_server(dir.path()).unwrap();
    assert!(message(ImportLock::acquire(dir.path())).contains("in use"));
    drop((running, other));
    ImportLock::acquire(dir.path()).unwrap();
}

#[test]
fn sharing_fails_if_an_import_takes_the_directory_in_between() {
    let dir = tempfile::tempdir().unwrap();
    let migration = lock_for_migration(dir.path()).unwrap();
    // share() unlocks, and an import takes the directory before share()
    // locks it shared again. (Unlocking twice is an error on Windows, so
    // the test takes the two steps itself.)
    migration.file.unlock().unwrap();
    let import = ImportLock::acquire(dir.path()).unwrap();
    assert!(message(shared(&migration.file, dir.path())).contains("an import"));
    drop(import);
}

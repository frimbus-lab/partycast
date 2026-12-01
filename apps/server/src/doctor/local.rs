//! Checks of this machine alone: the data directory, the database, disk
//! space, backups and the clock.

use std::path::Path;
use std::time::{Duration, SystemTime};

use super::report::Finding;
use crate::backup::BackupConfig;
use crate::hosting::host::Host;

/// `PRAGMA integrity_check` and the schema version, against this build's.
pub fn database(data_dir: &Path) -> Finding {
    const CHECK: &str = "database";
    let path = data_dir.join("partycast.db");
    if !path.exists() {
        return Finding::warn(
            CHECK,
            "no database yet",
            "start the server once; it creates one",
        );
    }
    match integrity(&path) {
        Ok((result, stored)) => judge_database(&result, stored, crate::db::schema_version()),
        Err(error) => Finding::fail(
            CHECK,
            format!("cannot read {}: {error:#}", path.display()),
            "stop anything else using it, and check its permissions",
        ),
    }
}

/// Opens the database as a snapshot does, read-write without creating
/// anything, and asks SQLite to check it.
fn integrity(path: &Path) -> anyhow::Result<(String, u32)> {
    let flags =
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let connection = rusqlite::Connection::open_with_flags(path, flags)?;
    connection.busy_timeout(Duration::from_secs(5))?;
    let result: String = connection.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    let stored: u32 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    Ok((result, stored))
}

pub fn judge_database(integrity: &str, stored: u32, supported: u32) -> Finding {
    const CHECK: &str = "database";
    if integrity != "ok" {
        let first = integrity.lines().next().unwrap_or_default();
        return Finding::fail(
            CHECK,
            format!("SQLite finds damage: {first}"),
            "stop the server and restore the newest backup with `partycast-server import <backup> --replace`",
        );
    }
    match stored.cmp(&supported) {
        std::cmp::Ordering::Equal => {
            Finding::pass(CHECK, format!("intact, schema version {stored}"))
        }
        std::cmp::Ordering::Less => Finding::warn(
            CHECK,
            format!("intact, schema version {stored}; this version migrates it to {supported}"),
            "restart the server; it backs up, then migrates",
        ),
        std::cmp::Ordering::Greater => Finding::fail(
            CHECK,
            format!("schema version {stored} is newer than this version supports ({supported})"),
            "run the newer release that wrote it, or `partycast-server rollback`",
        ),
    }
}

// Only the Unix disk check measures free space.
#[cfg_attr(not(unix), allow(dead_code))]
pub fn judge_disk(available: u64, total: u64) -> Finding {
    const GIB: u64 = 1 << 30;
    let tenths = |bytes: u64| format!("{}.{}", bytes / GIB, bytes % GIB * 10 / GIB);
    let text = format!("{} GiB free of {} GiB", tenths(available), tenths(total));
    let fix = "free space or grow the disk; backups and uploads need room";
    if available < GIB / 2 {
        Finding::fail("disk", text, fix)
    } else if available < 2 * GIB || available.saturating_mul(10) < total {
        Finding::warn("disk", text, fix)
    } else {
        Finding::pass("disk", text)
    }
}

/// Whether backups are configured and recent.
pub fn backups(
    data_dir: &Path,
    config: &BackupConfig,
    has_passphrase: bool,
    now: SystemTime,
) -> Finding {
    const CHECK: &str = "backups";
    let Some(interval) = config.interval.0 else {
        return Finding::warn(
            CHECK,
            "scheduled backups are off (backup.interval = \"off\")",
            "set backup.interval, such as 24h",
        );
    };
    if !has_passphrase {
        return Finding::warn(
            CHECK,
            "no backup passphrase, so no backups are written and upgrades cannot be rolled back",
            "run `partycast-server setup --only backups`, or set backup.passphrase_file",
        );
    }
    let dir = config.dir(data_dir);
    let newest = crate::backup::list(&dir)
        .ok()
        .and_then(|found| found.last().cloned());
    let age = newest
        .as_ref()
        .and_then(|path| std::fs::metadata(path).ok()?.modified().ok())
        .and_then(|written| now.duration_since(written).ok());
    judge_backups(&dir, interval, age)
}

pub fn judge_backups(dir: &Path, interval: Duration, age: Option<Duration>) -> Finding {
    let every = format!("every {}h", interval.as_secs() / 3600);
    match age {
        None => Finding::warn(
            "backups",
            format!("{every}, but none in {} yet", dir.display()),
            "wait one interval after the first start, or run `partycast-server backup`",
        ),
        Some(age) if age > interval * 2 => Finding::warn(
            "backups",
            format!("{every}, but the newest is {}h old", age.as_secs() / 3600),
            "read the server's log for backup errors",
        ),
        Some(age) => Finding::pass(
            "backups",
            format!(
                "{every}; the newest, in {}, is {}h old; copy them off this machine too",
                dir.display(),
                age.as_secs() / 3600
            ),
        ),
    }
}

/// Whether the clock is kept in sync, as systemd sees it.
pub fn clock(host: &dyn Host) -> Finding {
    const CHECK: &str = "clock";
    let synced = host.run(
        "timedatectl",
        &["show", "--property=NTPSynchronized", "--value"],
    );
    match synced
        .ok()
        .filter(|ran| ran.success)
        .map(|ran| ran.stdout.trim().to_owned())
        .as_deref()
    {
        Some("yes") => Finding::pass(CHECK, "synchronized with NTP"),
        Some(_) => Finding::warn(
            CHECK,
            "not synchronized with NTP; certificates and sign-ins need a correct clock",
            "sudo timedatectl set-ntp true",
        ),
        None => Finding::skip(CHECK, "timedatectl is not available here"),
    }
}

#[cfg(test)]
mod tests;

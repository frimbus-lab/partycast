//! A consistent copy of a live `partycast.db`, taken with SQLite's online
//! backup API while the server keeps writing.

use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

use anyhow::{Context, bail};
use rusqlite::backup::{Backup, StepResult};
use rusqlite::{Connection, OpenFlags};
use tempfile::NamedTempFile;

use super::layout::DATABASE;

/// A snapshot in a temporary file, removed when this is dropped.
#[derive(Debug)]
pub(crate) struct Snapshot {
    pub file: NamedTempFile,
    pub schema_version: u32,
    pub records: BTreeMap<String, u64>,
}

/// Copies `<data_dir>/partycast.db` into a temporary file in `data_dir`, as
/// private as the database itself.
///
/// The whole copy is one step under one read transaction, which in WAL mode
/// does not block the server's writes and sees none that commit meanwhile.
///
/// # Errors
/// Fails if the database is missing or unreadable.
pub(crate) fn take(data_dir: &Path) -> anyhow::Result<Snapshot> {
    let path = data_dir.join(DATABASE);
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let source = Connection::open_with_flags(&path, flags)
        .with_context(|| format!("cannot open {}", path.display()))?;
    source.busy_timeout(Duration::from_secs(5))?;
    let file = tempfile::Builder::new()
        .prefix(".snapshot-")
        .suffix(".db")
        .tempfile_in(data_dir)
        .with_context(|| format!("cannot create a snapshot in {}", data_dir.display()))?;
    let mut target = Connection::open(file.path())?;
    copy(&source, &mut target).context("cannot copy the database")?;
    let schema_version = target.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let records = count_records(&target)?;
    target.close().map_err(|(_, error)| error)?;
    Ok(Snapshot {
        file,
        schema_version,
        records,
    })
}

fn copy(source: &Connection, target: &mut Connection) -> anyhow::Result<()> {
    let backup = Backup::new(source, target)?;
    for _ in 0..200 {
        match backup.step(-1)? {
            StepResult::Done => return Ok(()),
            StepResult::More => {}
            // Another connection holds a lock SQLite's busy handler does not
            // wait for; try again shortly.
            _ => std::thread::sleep(Duration::from_millis(50)),
        }
    }
    bail!("the database stayed locked for 10 seconds")
}

/// Rows per table, for the manifest.
fn count_records(connection: &Connection) -> rusqlite::Result<BTreeMap<String, u64>> {
    let mut statement = connection.prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
    )?;
    let tables = statement
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    tables
        .into_iter()
        .map(|table| {
            let quoted = table.replace('"', "\"\"");
            let count =
                connection.query_row(&format!("SELECT count(*) FROM \"{quoted}\""), [], |row| {
                    row.get::<_, u64>(0)
                })?;
            Ok((table, count))
        })
        .collect()
}

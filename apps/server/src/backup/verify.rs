//! `partycast-server backup verify <file>`: says in plain words whether a
//! backup can be restored, and whether this build can restore it.

use std::io::{self, Read};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use super::utc_parts;
use crate::archive::{self, Passphrase, Problem, Verified};
use crate::db;
use crate::doctor::report::{Finding, Report};

/// The archive is read on a blocking thread; Ctrl+C stops it, through
/// its input, so that the temporary directory is still removed.
///
/// # Errors
/// Fails only if the blocking thread panics.
pub async fn run(input: Box<dyn Read + Send>, passphrase: Passphrase) -> anyhow::Result<Report> {
    let stop = Arc::new(AtomicBool::new(false));
    let input = Stoppable {
        inner: input,
        stop: Arc::clone(&stop),
    };
    let scratch = std::env::temp_dir();
    let mut task =
        tokio::task::spawn_blocking(move || archive::verify(input, &passphrase, &scratch));
    let result = tokio::select! {
        result = &mut task => result?,
        _ = tokio::signal::ctrl_c() => {
            stop.store(true, Ordering::Relaxed);
            drop(task.await?);
            anyhow::bail!("interrupted; the temporary copy was removed");
        }
    };
    Ok(report(&result, db::schema_version()))
}

/// The findings for `result`, for a build whose schema version is
/// `supported`.
pub fn report(result: &Result<Verified, Problem>, supported: u32) -> Report {
    let mut report = Report::new();
    match result {
        Ok(verified) => {
            for finding in sound(verified, supported) {
                report.add(finding);
            }
        }
        Err(problem) => report.add(failed(problem)),
    }
    report
}

fn sound(verified: &Verified, supported: u32) -> [Finding; 4] {
    let manifest = &verified.manifest;
    let archive = Finding::pass(
        "archive",
        format!(
            "{}, decrypted to its end; {} files match their sizes and SHA-256 digests",
            size(verified.bytes),
            manifest.files.len()
        ),
    );
    let taken = Finding::pass(
        "taken",
        format!(
            "{} by {} {}, for the server {}",
            utc(manifest.created_at),
            manifest.software,
            manifest.software_version,
            manifest.fingerprint
        ),
    );
    [
        archive,
        taken,
        database(verified),
        restorable(manifest, supported),
    ]
}

fn database(verified: &Verified) -> Finding {
    let contents: String = [
        (verified.members, "members"),
        (verified.channels, "channels"),
        (verified.messages, "messages"),
    ]
    .into_iter()
    .filter_map(|(count, name)| count.map(|count| format!("; {count} {name}")))
    .collect();
    Finding::pass(
        "database",
        format!(
            "restored and opened read-only: schema version {}, SQLite's integrity check \
             passes, the server key matches{contents}",
            verified.manifest.schema_version
        ),
    )
}

fn restorable(manifest: &archive::Manifest, supported: u32) -> Finding {
    if manifest.schema_version <= supported {
        return Finding::pass(
            "restore",
            format!(
                "this build can restore it (schema version {} of {supported}); `import` \
                 migrates an older one",
                manifest.schema_version
            ),
        );
    }
    Finding::fail(
        "restore",
        format!(
            "this build cannot restore it: its schema version is {}, and this build knows up \
             to {supported}",
            manifest.schema_version
        ),
        format!(
            "restore it with partycast-server {} or newer",
            manifest.software_version
        ),
    )
}

/// The fix for an archive whose bytes are damaged.
const UNUSABLE: &str = "this copy cannot be restored: use another backup, and check the disk \
                        or the copy that produced this one";

fn failed(problem: &Problem) -> Finding {
    let (check, fix) = match problem {
        Problem::Unreadable(_) => ("archive", "check the path, its permissions and free space"),
        Problem::WrongPassphrase => (
            "passphrase",
            "use the passphrase the server had when it wrote this backup: \
             backup.passphrase_file, PARTYCAST_BACKUP_PASSPHRASE or the prompt",
        ),
        Problem::NotArchive(_) => ("archive", "give a file `backup` or `export` wrote"),
        Problem::Truncated => (
            "archive",
            "copy it again in full, and compare its size with the original's",
        ),
        Problem::Damaged(_) => ("archive", UNUSABLE),
        Problem::Contents(_) => ("contents", UNUSABLE),
    };
    Finding::fail(check, problem.to_string(), fix)
}

/// `1234567 bytes (1.2 MiB)`.
fn size(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["KiB", "MiB", "GiB", "TiB"];
    let mut unit = None;
    let mut divisor = 1_u64;
    for name in UNITS {
        if bytes / divisor < 1024 {
            break;
        }
        divisor *= 1024;
        unit = Some(name);
    }
    let tenths = u128::from(bytes) * 10 / u128::from(divisor);
    unit.map_or_else(
        || format!("{bytes} bytes"),
        |unit| format!("{bytes} bytes ({}.{} {unit})", tenths / 10, tenths % 10),
    )
}

/// `2026-12-05 03:00:00 UTC`.
fn utc(unix_seconds: i64) -> String {
    let [year, month, day, hour, minute, second] = utc_parts(unix_seconds);
    format!("{year:04}-{month:02}-{day:02} {hour:02}:{minute:02}:{second:02} UTC")
}

/// Input that fails once `stop` is set.
struct Stoppable {
    inner: Box<dyn Read + Send>,
    stop: Arc<AtomicBool>,
}

impl Read for Stoppable {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.stop.load(Ordering::Relaxed) {
            // Not `Interrupted`, which readers retry.
            return Err(io::Error::other("stopped by Ctrl+C"));
        }
        self.inner.read(buf)
    }
}

#[cfg(test)]
mod tests;

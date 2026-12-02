//! The checks that read Unix ownership and modes: the data directory's
//! permissions, free space, and the database read as its owner. Other
//! platforms have neither, and report these checks as not available there.

use std::os::unix::fs::MetadataExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};

use anyhow::Context;

use super::local::{self, judge_disk};
use super::report::Finding;
use crate::hosting::host::Host;

/// A file or directory that more than its owner can read, or that another
/// account owns.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Exposed {
    pub path: PathBuf,
    pub mode: u32,
    pub foreign_owner: bool,
}

/// Every entry of the data that is not owner-only or not owned by the data
/// directory's owner (`docs/spec/data.md` §1). Blobs are checked one level
/// deep; backups are checked by name.
pub fn exposed(data_dir: &Path) -> std::io::Result<Vec<Exposed>> {
    let owner = std::fs::metadata(data_dir)?.uid();
    let mut found = Vec::new();
    for path in data_paths(data_dir)? {
        let metadata = std::fs::symlink_metadata(&path)?;
        let (mode, foreign_owner) = (metadata.mode() & 0o7777, metadata.uid() != owner);
        if mode & 0o077 != 0 || foreign_owner {
            found.push(Exposed {
                path,
                mode,
                foreign_owner,
            });
        }
    }
    Ok(found)
}

/// The data directory, its subdirectories and their entries, and the
/// database's files.
fn data_paths(data_dir: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut paths = vec![data_dir.to_owned()];
    for entry in ["keys", "blobs", "backups"] {
        let dir = data_dir.join(entry);
        if dir.is_dir() {
            paths.push(dir.clone());
            paths.extend(
                std::fs::read_dir(&dir)?
                    .filter_map(Result::ok)
                    .map(|e| e.path()),
            );
        }
    }
    let database = ["partycast.db", "partycast.db-wal", "partycast.db-shm"];
    paths.extend(
        database
            .iter()
            .map(|name| data_dir.join(name))
            .filter(|path| path.exists()),
    );
    Ok(paths)
}

pub fn permissions(data_dir: &Path) -> Finding {
    const CHECK: &str = "permissions";
    let dir = data_dir.display();
    let found = match exposed(data_dir) {
        Ok(found) => found,
        Err(error) => {
            let fix = "check data_dir in the configuration";
            return Finding::fail(CHECK, format!("cannot read {dir}: {error}"), fix);
        }
    };
    let Some(first) = found.first() else {
        return Finding::pass(
            CHECK,
            format!("{dir} and its contents are readable by their owner alone"),
        );
    };
    let what = if first.foreign_owner {
        "belongs to another account"
    } else {
        "is readable by others"
    };
    let message = format!(
        "{} {what} (mode {:04o}), and {} more",
        first.path.display(),
        first.mode,
        found.len() - 1
    );
    let fix = format!("chown -R \"$(stat -c %U {dir})\": {dir} && chmod -R go-rwx {dir}");
    Finding::fail(CHECK, message, fix)
}

/// Free space where the data lives.
pub fn disk(data_dir: &Path) -> Finding {
    match rustix::fs::statvfs(data_dir) {
        Ok(stats) => judge_disk(
            stats.f_bavail.saturating_mul(stats.f_frsize),
            stats.f_blocks.saturating_mul(stats.f_frsize),
        ),
        Err(error) => Finding::skip("disk", format!("cannot measure free space: {error}")),
    }
}

/// The database finding. As root, the check runs as the data directory's
/// owner, so that SQLite never leaves a file root owns in it.
pub fn database(data_dir: &Path, path: Option<&Path>, host: &dyn Host) -> Finding {
    let owner = std::fs::metadata(data_dir).map(|metadata| (metadata.uid(), metadata.gid()));
    match owner {
        Ok((uid, gid)) if host.is_root() && uid != 0 => {
            as_owner(path, uid, gid).unwrap_or_else(|error| {
                Finding::fail(
                    "database",
                    format!("cannot check it as its owner: {error:#}"),
                    "run doctor as the service account: sudo -u partycast partycast-server doctor",
                )
            })
        }
        _ => local::database(data_dir),
    }
}

fn as_owner(path: Option<&Path>, uid: u32, gid: u32) -> anyhow::Result<Finding> {
    let mut command = std::process::Command::new(std::env::current_exe()?);
    if let Some(path) = path {
        command.arg("--config").arg(PathBuf::from(path));
    }
    let output = command
        .args(["doctor", "--database-only"])
        .uid(uid)
        .gid(gid)
        .output()?;
    let text = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str(text.trim())
        .with_context(|| String::from_utf8_lossy(&output.stderr).trim().to_owned())
}

#[cfg(test)]
mod tests;

//! `partycast-server rollback` (ADR 0026): goes back to the release
//! `self-update` or `install.sh` kept as `<executable>.previous`, restoring
//! the backup taken before the newer release migrated the database, if it
//! did. ADR 0015 made that backup; this command uses it.

use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use std::fmt::Write as _;

use anyhow::{Context, bail, ensure};
use semver::Version;

use super::self_update::{previous_path, reported_version};
use crate::backup::pre_migration;

/// Backups written up to this long before the swap still count, for clocks
/// and file systems with coarse timestamps.
const SLACK_SECONDS: i64 = 60;

/// What a rollback will do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub executable: PathBuf,
    pub previous: PathBuf,
    /// The release installed now.
    pub from: Version,
    /// The release kept as `.previous`.
    pub to: Version,
    /// The pre-migration backup to restore with `to`, when `from`
    /// migrated the database after it was installed.
    pub restore: Option<PathBuf>,
}

/// Works out the rollback of `executable`, whose backups are in
/// `backup_dir`.
///
/// # Errors
/// Fails if no older release is kept, or it does not run.
pub fn plan(executable: &Path, backup_dir: &Path) -> anyhow::Result<Plan> {
    let previous = previous_path(executable);
    ensure!(
        previous.exists(),
        "there is no previous release at {}: rollback goes back after `self-update` or \
         install.sh, which keep one",
        previous.display()
    );
    let version = |path: &Path| {
        reported_version(path)
            .ok()
            .flatten()
            .with_context(|| format!("{} does not run or report its version", path.display()))
    };
    let (from, to) = (version(executable)?, version(&previous)?);
    ensure!(
        to < from,
        "{} is {to}, not older than {from}; nothing to roll back",
        previous.display()
    );
    // Linking `.previous` and renaming the new release over the executable
    // changed `.previous`'s status time: when the swap happened.
    let swapped_at = std::fs::metadata(&previous)?.ctime();
    let restore = migration_backup(backup_dir, swapped_at - SLACK_SECONDS);
    Ok(Plan {
        executable: executable.to_owned(),
        previous,
        from,
        to,
        restore,
    })
}

/// The newest pre-migration backup written at or after `since`: the one
/// the newer release took before its migration.
pub fn migration_backup(dir: &Path, since: i64) -> Option<PathBuf> {
    let written = |path: &PathBuf| {
        std::fs::metadata(path)
            .map(|metadata| metadata.mtime())
            .ok()
    };
    pre_migration::list(dir)
        .ok()?
        .into_iter()
        .filter(|path| written(path).is_some_and(|time| time >= since))
        .max_by_key(|path| written(path))
}

impl Plan {
    /// What will happen, for the operator to confirm.
    pub fn describe(&self) -> String {
        let mut text = format!(
            "Roll back from {} to {}: {} becomes {} again; {} is kept as {}.",
            self.from,
            self.to,
            self.executable.display(),
            self.to,
            self.from,
            rolled_back_path(&self.executable).display()
        );
        match &self.restore {
            Some(backup) => {
                let _ = write!(
                    text,
                    "\n{} migrated the database after it was installed, so {} restores the backup \
                 taken just before: {}.\nEverything written since then is lost.",
                    self.from,
                    self.to,
                    backup.display()
                );
            }
            None => text.push_str("\nNo migration happened since, so the data stays as it is."),
        }
        text
    }

    /// Checks that the older release accepts the configuration, restores
    /// the backup with it if needed, then puts it back in place. The older
    /// release runs as the owner of `data_dir`, so that what it restores
    /// stays the service's. Its `import` refuses while the server runs.
    ///
    /// # Errors
    /// Fails, changing nothing, if the older release refuses the
    /// configuration or the import fails; or if the files cannot be swapped.
    pub fn execute(
        &self,
        data_dir: &Path,
        config: Option<&Path>,
        passphrase_file: Option<&Path>,
    ) -> anyhow::Result<()> {
        let owner = owner(data_dir)?;
        let mut check = self.previous_command(config, owner);
        let checked = check.arg("fingerprint").output()?;
        ensure!(
            checked.status.success(),
            "{} refuses the configuration, so nothing was changed; remove what it does not \
             know, then roll back again:\n{}",
            self.to,
            String::from_utf8_lossy(&checked.stderr).trim()
        );
        if let Some(backup) = &self.restore {
            let mut import = self.previous_command(config, owner);
            if let Some(file) = passphrase_file {
                import.env(crate::archive::PASSPHRASE_FILE_ENV, file);
            }
            let status = import.arg("import").arg(backup).arg("--replace").status()?;
            ensure!(
                status.success(),
                "restoring {} failed; nothing else was changed",
                backup.display()
            );
        }
        self.swap()
    }

    fn previous_command(&self, config: Option<&Path>, owner: Option<(u32, u32)>) -> Command {
        use std::os::unix::process::CommandExt;
        let mut command = Command::new(&self.previous);
        if let Some((uid, gid)) = owner {
            command.uid(uid).gid(gid);
        }
        if let Some(config) = config {
            command.arg("--config").arg(config);
        }
        command
    }

    /// Keeps the newer release as `.rolled-back` and renames `.previous`
    /// over the executable.
    fn swap(&self) -> anyhow::Result<()> {
        let kept = rolled_back_path(&self.executable);
        match std::fs::remove_file(&kept) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => bail!(error),
            _ => {}
        }
        std::fs::hard_link(&self.executable, &kept)
            .or_else(|_| std::fs::copy(&self.executable, &kept).map(drop))
            .with_context(|| format!("cannot keep {} as {}", self.from, kept.display()))?;
        std::fs::rename(&self.previous, &self.executable)
            .with_context(|| format!("cannot put {} back", self.to))?;
        Ok(())
    }
}

/// The owner of `data_dir` to run the older release as, when this process
/// is root and someone else owns it.
fn owner(data_dir: &Path) -> anyhow::Result<Option<(u32, u32)>> {
    let metadata = std::fs::metadata(data_dir)
        .with_context(|| format!("cannot read {}", data_dir.display()))?;
    let root = rustix::process::geteuid().is_root();
    Ok((root && metadata.uid() != 0).then(|| (metadata.uid(), metadata.gid())))
}

/// Where a rollback keeps the release it replaced.
pub fn rolled_back_path(executable: &Path) -> PathBuf {
    let mut path = executable.as_os_str().to_owned();
    path.push(".rolled-back");
    PathBuf::from(path)
}

#[cfg(test)]
mod tests;

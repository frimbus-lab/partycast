//! `partycast-server backup`: write a backup now, or verify one.

use std::io;
use std::path::{Path, PathBuf};

use anyhow::Context;
use clap::Subcommand;
use partycast_server::archive::Passphrase;
use partycast_server::backup;
use partycast_server::config::Storage;

#[derive(Debug, Subcommand)]
pub enum BackupCommand {
    /// Check that a backup can be restored, without touching the data
    /// directory.
    ///
    /// Decrypts and reads all of it, checks every file against the
    /// manifest, restores it into a private temporary directory (`TMPDIR`),
    /// runs SQLite's integrity check, and says whether this build can
    /// restore it. Exits 1 if anything fails. The passphrase comes as for
    /// `import`; no configuration is needed.
    Verify {
        /// The archive, or `-` for standard input.
        file: PathBuf,
        /// Print JSON for scripts instead of text.
        #[arg(long)]
        json: bool,
    },
}

/// Writes a backup now, or verifies one.
pub async fn run(path: Option<&Path>, command: Option<BackupCommand>) -> anyhow::Result<()> {
    if let Some(BackupCommand::Verify { file, json }) = command {
        return verify_backup(path, &file, json).await;
    }
    let storage = Storage::load(path)?;
    let passphrase = Passphrase::for_command(storage.backup.passphrase_file.as_deref(), true)?;
    let file = backup::run_once(&storage.data_dir, &storage.backup, &passphrase)?;
    println!("Wrote {}", file.display());
    Ok(())
}

/// `backup verify`: also on a computer with no configuration, where the
/// passphrase comes from the environment or a prompt.
async fn verify_backup(path: Option<&Path>, file: &Path, json: bool) -> anyhow::Result<()> {
    let passphrase_file = match path {
        Some(_) => Storage::load(path)?.backup.passphrase_file,
        None => Storage::load(None)
            .ok()
            .and_then(|storage| storage.backup.passphrase_file),
    };
    let passphrase = Passphrase::for_command(passphrase_file.as_deref(), false)?;
    let input: Box<dyn io::Read + Send> = if crate::is_stdio(file) {
        Box::new(io::stdin())
    } else {
        let opened = std::fs::File::open(file);
        Box::new(opened.with_context(|| format!("cannot open {}", file.display()))?)
    };
    crate::finish(&backup::verify::run(input, passphrase).await?, json)
}

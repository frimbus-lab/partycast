//! Restoring an archive into a data directory.
//!
//! Members are unpacked into a staging directory inside the data directory
//! and checked against the manifest as they stream past. Only when every
//! digest matches, the database passes its integrity check and the key
//! matches the fingerprint does anything move into place, so a damaged
//! archive or a wrong passphrase leaves the data directory as it was.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use anyhow::{Context, anyhow, bail, ensure};
use partycast_identity::PublicKey;
use rusqlite::{Connection, OpenFlags};

use super::Passphrase;
use super::digest::Hashing;
use super::layout::{self, DATABASE};
use super::lock::ImportLock;
use super::manifest::{FileEntry, MAX_MANIFEST_BYTES, Manifest};
use super::seal::{Unsealed, damaged};
use crate::keys::{create_private_dir, private_file_options};
use crate::{db, keys};

const STAGING: &str = ".partycast-import";
const REPLACED: &str = ".partycast-replaced";

/// Restores the archive at `archive` into `data_dir`; see [`import_from`].
///
/// # Errors
/// Fails if `archive` cannot be opened, or as [`import_from`].
pub fn import(
    data_dir: &Path,
    archive: &Path,
    passphrase: &Passphrase,
    replace: bool,
) -> anyhow::Result<Manifest> {
    let file = File::open(archive).with_context(|| format!("cannot open {}", archive.display()))?;
    import_from(data_dir, file, passphrase, replace)
}

/// Restores the archive read from `input` into `data_dir`, creating the
/// directory if needed.
///
/// # Errors
/// Fails, changing nothing, if `data_dir` already holds server data and
/// `replace` is false, a server is using it, the passphrase is wrong, the
/// archive is damaged or modified, or it was written by a newer server.
pub fn import_from(
    data_dir: &Path,
    input: impl Read,
    passphrase: &Passphrase,
    replace: bool,
) -> anyhow::Result<Manifest> {
    create_private_dir(data_dir)
        .with_context(|| format!("cannot create {}", data_dir.display()))?;
    let mut lock = ImportLock::acquire(data_dir)?;
    check_target(data_dir, replace)?;
    lock.lock_database(data_dir)?;
    let staging = Staging::create(data_dir)?;
    let mut unsealed = Unsealed::open(input, passphrase)?;
    let manifest = extract_all(&mut unsealed, &staging.dir, db::schema_version())?;
    unsealed.finish()?;
    check_database(&staging.dir, &manifest)?;
    check_key(&staging.dir, &manifest)?;
    lock.release_database();
    staging.install(data_dir)?;
    Ok(manifest)
}

/// Refuses a data directory that holds server data, unless `replace`, or
/// the previous data an interrupted import set aside.
fn check_target(data_dir: &Path, replace: bool) -> anyhow::Result<()> {
    let replaced = data_dir.join(REPLACED);
    ensure!(
        !replaced.try_exists()?,
        "{} exists: an earlier import was interrupted, and it may hold the previous server \
         data. Move it out of the data directory, check it, then import again",
        replaced.display()
    );
    let present = layout::present_entries(data_dir)?;
    ensure!(
        replace || present.is_empty(),
        "{} already holds server data ({}); pass --replace to overwrite it",
        data_dir.display(),
        present.join(", ")
    );
    Ok(())
}

/// Reads the manifest, then writes every member it lists into `root`,
/// refusing a schema newer than `max_schema`.
pub(super) fn extract_all(
    plaintext: impl Read,
    root: &Path,
    max_schema: u32,
) -> anyhow::Result<Manifest> {
    let mut tar = tar::Archive::new(plaintext);
    let mut entries = tar.entries().map_err(damaged)?;
    let first = entries
        .next()
        .ok_or_else(|| anyhow!("the archive is empty"))?;
    let manifest = read_manifest(first.map_err(damaged)?)?;
    manifest.check(max_schema)?;
    let mut pending: HashMap<&str, &FileEntry> = manifest
        .files
        .iter()
        .map(|file| (file.path.as_str(), file))
        .collect();
    for entry in entries {
        extract(entry.map_err(damaged)?, &mut pending, root)?;
    }
    if let Some(missing) = pending.keys().next() {
        bail!("the archive lacks `{missing}`, which its manifest lists");
    }
    Ok(manifest)
}

fn read_manifest(entry: tar::Entry<'_, impl Read>) -> anyhow::Result<Manifest> {
    ensure!(
        member_name(&entry)? == layout::MANIFEST,
        "the archive does not start with {}",
        layout::MANIFEST
    );
    ensure!(
        entry.size() <= MAX_MANIFEST_BYTES,
        "the manifest is too large"
    );
    let mut json = Vec::new();
    entry
        .take(MAX_MANIFEST_BYTES)
        .read_to_end(&mut json)
        .map_err(damaged)?;
    serde_json::from_slice(&json).context("the manifest is not valid")
}

fn member_name(entry: &tar::Entry<'_, impl Read>) -> anyhow::Result<String> {
    String::from_utf8(entry.path_bytes().into_owned())
        .map_err(|_| anyhow!("the archive has a member whose name is not UTF-8"))
}

/// Writes one member into `root`, checking it against its manifest entry.
fn extract(
    entry: tar::Entry<'_, impl Read>,
    pending: &mut HashMap<&str, &FileEntry>,
    root: &Path,
) -> anyhow::Result<()> {
    let path = member_name(&entry)?;
    let expected = pending
        .remove(path.as_str())
        .ok_or_else(|| anyhow!("the archive holds `{path}`, which its manifest does not list"))?;
    ensure!(
        entry.header().entry_type() == tar::EntryType::Regular,
        "`{path}` is not a regular file"
    );
    ensure!(
        entry.size() == expected.size,
        "`{path}` does not have the size in the manifest; the archive is damaged or was modified"
    );
    let target = layout::member_path(root, &path);
    if let Some(parent) = target.parent() {
        create_private_dir(parent)?;
    }
    let mut output = private_file_options().create_new(true).open(&target)?;
    let mut reader = Hashing::new(entry);
    io::copy(&mut reader, &mut output).map_err(damaged)?;
    let (sha256, size) = reader.finish();
    ensure!(
        sha256 == expected.sha256 && size == expected.size,
        "`{path}` does not match the digest in the manifest; the archive is damaged or was modified"
    );
    ensure!(
        layout::blob_digest(&path).is_none_or(|name| name == sha256),
        "blob `{path}` does not match its name"
    );
    output.sync_all()?;
    Ok(())
}

/// Checks the restored database and migrates it to this server's schema.
fn check_database(root: &Path, manifest: &Manifest) -> anyhow::Result<()> {
    let connection =
        Connection::open_with_flags(root.join(DATABASE), OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    check_integrity(&connection, manifest)?;
    connection.close().map_err(|(_, error)| error)?;
    let version = manifest.schema_version;
    if version < db::schema_version() {
        drop(db::Database::open(root)?);
        tracing::info!(
            from = version,
            to = db::schema_version(),
            "migrated the imported database"
        );
    }
    Ok(())
}

/// Checks that a restored database has the manifest's schema version and
/// passes SQLite's integrity check.
pub(super) fn check_integrity(connection: &Connection, manifest: &Manifest) -> anyhow::Result<()> {
    let version: u32 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    ensure!(
        version == manifest.schema_version,
        "partycast.db has schema version {version}, but the manifest says {}",
        manifest.schema_version
    );
    let integrity: String = connection.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    ensure!(
        integrity == "ok",
        "partycast.db fails its integrity check: {integrity}"
    );
    Ok(())
}

pub(super) fn check_key(root: &Path, manifest: &Manifest) -> anyhow::Result<()> {
    let fingerprint = PublicKey::of(&keys::load(root)?).fingerprint().to_string();
    ensure!(
        fingerprint == manifest.fingerprint,
        "keys/server.key does not match the fingerprint in the manifest"
    );
    Ok(())
}

/// A private directory beside the data, removed when dropped.
struct Staging {
    dir: PathBuf,
}

impl Staging {
    fn create(data_dir: &Path) -> anyhow::Result<Self> {
        let dir = data_dir.join(STAGING);
        remove_if_present(&dir)?;
        create_private_dir(&dir).with_context(|| format!("cannot create {}", dir.display()))?;
        Ok(Self { dir })
    }

    /// Moves the existing data aside, the staged data in, then removes the
    /// old data. If a move fails, everything moved so far is put back.
    fn install(self, data_dir: &Path) -> anyhow::Result<()> {
        let replaced = data_dir.join(REPLACED);
        create_private_dir(&replaced)?;
        // Listed now: closing the database lock may have removed its log.
        let present = layout::present_entries(data_dir)?;
        if let Err(error) = move_all(data_dir, &replaced, &present) {
            let _ = fs::remove_dir(&replaced);
            return Err(error);
        }
        let staged = layout::present_entries(&self.dir)?;
        if let Err(error) = move_all(&self.dir, data_dir, &staged) {
            move_all(&replaced, data_dir, &present).with_context(|| {
                format!(
                    "cannot restore the previous data from {}",
                    replaced.display()
                )
            })?;
            fs::remove_dir(&replaced)?;
            return Err(error.context("cannot move the imported data into place"));
        }
        if let Err(error) = fs::remove_dir_all(&replaced) {
            tracing::warn!(path = %replaced.display(), %error, "cannot remove the replaced data");
        }
        Ok(())
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

/// Moves `entries` from `from` to `to`, skipping any that no longer exist.
/// If a move fails, the entries already moved go back.
fn move_all(from: &Path, to: &Path, entries: &[&str]) -> anyhow::Result<()> {
    let mut moved = Vec::new();
    for entry in entries {
        match fs::rename(from.join(entry), to.join(entry)) {
            Ok(()) => moved.push(*entry),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => {
                for done in moved.iter().rev() {
                    let _ = fs::rename(to.join(done), from.join(done));
                }
                return Err(error)
                    .with_context(|| format!("cannot move {}", from.join(entry).display()));
            }
        }
    }
    Ok(())
}

fn remove_if_present(dir: &Path) -> anyhow::Result<()> {
    match fs::remove_dir_all(dir) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            Err(error).with_context(|| format!("cannot remove {}", dir.display()))
        }
        _ => Ok(()),
    }
}

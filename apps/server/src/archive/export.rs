//! Writing an archive of a data directory, safe next to a running server.

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use anyhow::{Context, ensure};
use partycast_identity::PublicKey;

use super::digest::{self, Hashing};
use super::manifest::{FORMAT_VERSION, FileEntry, Manifest};
use super::{Passphrase, layout, seal, snapshot};
use crate::{db, keys};

/// A member to write, and the file its bytes come from.
struct Source {
    file: PathBuf,
    entry: FileEntry,
}

/// Writes an archive of `data_dir` to `destination`, which must not exist.
/// The file is created owner-only under a temporary name and renamed into
/// place once complete, so `destination` never holds a partial archive.
///
/// # Errors
/// Fails if `destination` exists, or as [`export_to`].
pub fn export(
    data_dir: &Path,
    destination: &Path,
    passphrase: &Passphrase,
) -> anyhow::Result<Manifest> {
    ensure!(
        !destination.try_exists()?,
        "{} already exists; choose another name or remove it",
        destination.display()
    );
    let directory = match destination.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        _ => Path::new("."),
    };
    // Created with mode 0600 on Unix.
    let mut partial = tempfile::Builder::new()
        .prefix(".partycast-")
        .suffix(".partial")
        .tempfile_in(directory)
        .with_context(|| format!("cannot create a file in {}", directory.display()))?;
    let manifest = export_to(data_dir, partial.as_file_mut(), passphrase)?;
    partial.as_file().sync_all()?;
    partial
        .persist_noclobber(destination)
        .map_err(|error| error.error)
        .with_context(|| format!("cannot create {}", destination.display()))?;
    Ok(manifest)
}

/// Writes an archive of `data_dir` to `output`, such as standard output.
///
/// # Errors
/// Fails if `data_dir` holds no server, the database has a newer schema than
/// this server, or a file cannot be read or written; `output` then holds an
/// incomplete archive.
pub fn export_to(
    data_dir: &Path,
    output: impl Write,
    passphrase: &Passphrase,
) -> anyhow::Result<Manifest> {
    let fingerprint = fingerprint(data_dir)?;
    let snapshot = snapshot::take(data_dir)?;
    let sources = sources(data_dir, snapshot.file.path())?;
    let manifest = Manifest {
        format_version: FORMAT_VERSION,
        software: env!("CARGO_PKG_NAME").to_owned(),
        software_version: env!("CARGO_PKG_VERSION").to_owned(),
        schema_version: snapshot.schema_version,
        fingerprint,
        created_at: db::unix_time(),
        records: snapshot.records.clone(),
        files: sources.iter().map(|source| source.entry.clone()).collect(),
    };
    // Import checks this too, so no archive is written that it refuses.
    manifest
        .check(db::schema_version())
        .context("cannot export this data directory")?;
    seal::write_sealed(output, passphrase, |out| {
        write_tar(out, &manifest, &sources)
    })?;
    Ok(manifest)
}

fn fingerprint(data_dir: &Path) -> anyhow::Result<String> {
    let key = keys::load(data_dir)
        .with_context(|| format!("no server in {}; check data_dir", data_dir.display()))?;
    Ok(PublicKey::of(&key).fingerprint().to_string())
}

/// The snapshot, then every key and blob, each with its digest.
fn sources(data_dir: &Path, snapshot: &Path) -> anyhow::Result<Vec<Source>> {
    let mut files = vec![(layout::DATABASE.to_owned(), snapshot.to_path_buf())];
    for path in layout::data_files(data_dir).context("cannot list the data directory")? {
        let file = layout::member_path(data_dir, &path);
        files.push((path, file));
    }
    files
        .into_iter()
        .map(|(path, file)| {
            let (sha256, size) = digest::of_file(&file)
                .with_context(|| format!("cannot read {}", file.display()))?;
            Ok(Source {
                file,
                entry: FileEntry { path, size, sha256 },
            })
        })
        .collect()
}

fn write_tar(out: &mut dyn Write, manifest: &Manifest, sources: &[Source]) -> anyhow::Result<()> {
    let mut builder = tar::Builder::new(out);
    let mtime = u64::try_from(manifest.created_at).unwrap_or_default();
    let json = serde_json::to_vec_pretty(manifest)?;
    append(
        &mut builder,
        layout::MANIFEST,
        json.len() as u64,
        mtime,
        json.as_slice(),
    )?;
    for source in sources {
        let file = File::open(&source.file)
            .with_context(|| format!("cannot read {}", source.file.display()))?;
        let entry = &source.entry;
        let mut reader = Hashing::new(file.take(entry.size));
        append(&mut builder, &entry.path, entry.size, mtime, &mut reader)?;
        ensure!(
            reader.finish() == (entry.sha256.clone(), entry.size),
            "{} changed during the export; run it again",
            source.file.display()
        );
    }
    builder.into_inner()?;
    Ok(())
}

/// Appends a regular, owner-only file.
fn append(
    builder: &mut tar::Builder<&mut dyn Write>,
    path: &str,
    size: u64,
    mtime: u64,
    data: impl Read,
) -> anyhow::Result<()> {
    let mut header = tar::Header::new_gnu();
    header.set_entry_type(tar::EntryType::Regular);
    header.set_size(size);
    header.set_mode(0o600);
    header.set_mtime(mtime);
    builder
        .append_data(&mut header, path, data)
        .with_context(|| format!("cannot add {path} to the archive"))
}

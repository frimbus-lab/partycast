//! The server's long-lived Ed25519 identity key.
//!
//! Losing this file changes the server fingerprint, which breaks every pinned
//! invitation and every member's derived key. Back it up with the data directory.

use std::fs::{self, DirBuilder, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use anyhow::{Context, anyhow};
use partycast_identity::{SecretSeed, SigningKey};
use zeroize::Zeroize;

/// Path of the key file inside the data directory.
pub fn key_path(data_dir: &Path) -> PathBuf {
    data_dir.join("keys").join("server.key")
}

/// Returns the existing server key, or creates one on first start.
///
/// # Errors
/// Fails if the file cannot be read or written, or holds anything other than a
/// 32-byte seed.
pub fn load_or_create(data_dir: &Path) -> anyhow::Result<SigningKey> {
    let path = key_path(data_dir);
    if path.exists() {
        return read(&path);
    }
    let key = create(&path)?;
    // Loud on purpose: on an existing server this means the data directory is wrong
    // or missing, and members will see a different server.
    tracing::warn!(path = %path.display(), "created a new server identity key");
    Ok(key)
}

/// Returns the existing server key without ever creating one.
///
/// # Errors
/// Fails if the file is missing or unreadable, or holds anything other than a
/// 32-byte seed.
pub fn load(data_dir: &Path) -> anyhow::Result<SigningKey> {
    read(&key_path(data_dir))
}

fn read(path: &Path) -> anyhow::Result<SigningKey> {
    let mut bytes = fs::read(path).with_context(|| format!("cannot read {}", path.display()))?;
    let seed: Result<[u8; 32], _> = bytes.as_slice().try_into();
    bytes.zeroize();
    let seed = seed.map_err(|_| anyhow!("{} must contain exactly 32 bytes", path.display()))?;
    Ok(SecretSeed::from_bytes(seed).signing_key())
}

fn create(path: &Path) -> anyhow::Result<SigningKey> {
    let parent = path.parent().context("key path has no parent directory")?;
    create_private_dir(parent).with_context(|| format!("cannot create {}", parent.display()))?;
    let mut seed = [0_u8; 32];
    getrandom::fill(&mut seed).map_err(|error| anyhow!("no system randomness: {error}"))?;
    let written = write_private(path, &seed);
    let key = SecretSeed::from_bytes(seed).signing_key();
    seed.zeroize();
    written.with_context(|| format!("cannot write {}", path.display()))?;
    Ok(key)
}

fn create_private_dir(path: &Path) -> std::io::Result<()> {
    let mut builder = DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

/// Writes a new file readable only by its owner, atomically and never overwriting:
/// the bytes go to a temporary file that is then hard-linked into place.
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let temporary = path.with_extension("tmp");
    let _ = fs::remove_file(&temporary);
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temporary)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    let linked = fs::hard_link(&temporary, path);
    fs::remove_file(&temporary)?;
    linked
}

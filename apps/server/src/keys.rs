//! Long-lived secrets in `<data_dir>/keys/`: the server's Ed25519 identity key
//! and the API secret of a managed LiveKit server.
//!
//! Losing the identity key changes the server fingerprint, which breaks every
//! pinned invitation and every member's derived key. Back it up with the data
//! directory.

use std::fs::{self, DirBuilder, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use anyhow::{Context, anyhow};
use data_encoding::BASE64URL_NOPAD;
use partycast_identity::{SecretSeed, SigningKey};
use zeroize::Zeroize;

/// Path of the server identity key inside the data directory.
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
    let (seed, created) = load_or_create_seed(&path)?;
    if created {
        // Loud on purpose: on an existing server this means the data directory is
        // wrong or missing, and members will see a different server.
        tracing::warn!(path = %path.display(), "created a new server identity key");
    }
    Ok(seed.signing_key())
}

/// Returns the existing server key without ever creating one.
///
/// # Errors
/// Fails if the file is missing or unreadable, or holds anything other than a
/// 32-byte seed.
pub fn load(data_dir: &Path) -> anyhow::Result<SigningKey> {
    Ok(read_seed(&key_path(data_dir))?.signing_key())
}

/// The API secret shared with a managed `livekit-server`, created on first use.
///
/// # Errors
/// Fails if the file cannot be read or written.
pub fn livekit_secret(data_dir: &Path) -> anyhow::Result<String> {
    let (seed, _) = load_or_create_seed(&data_dir.join("keys").join("livekit.secret"))?;
    Ok(BASE64URL_NOPAD.encode(seed.as_bytes()))
}

fn load_or_create_seed(path: &Path) -> anyhow::Result<(SecretSeed, bool)> {
    if path.exists() {
        return Ok((read_seed(path)?, false));
    }
    Ok((create_seed(path)?, true))
}

fn read_seed(path: &Path) -> anyhow::Result<SecretSeed> {
    let mut bytes = fs::read(path).with_context(|| format!("cannot read {}", path.display()))?;
    let seed: Result<[u8; 32], _> = bytes.as_slice().try_into();
    bytes.zeroize();
    let seed = seed.map_err(|_| anyhow!("{} must contain exactly 32 bytes", path.display()))?;
    Ok(SecretSeed::from_bytes(seed))
}

fn create_seed(path: &Path) -> anyhow::Result<SecretSeed> {
    let parent = path.parent().context("key path has no parent directory")?;
    create_private_dir(parent).with_context(|| format!("cannot create {}", parent.display()))?;
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| anyhow!("no system randomness: {error}"))?;
    let seed = SecretSeed::from_bytes(bytes);
    bytes.zeroize();
    write_private(path, seed.as_bytes())
        .with_context(|| format!("cannot write {}", path.display()))?;
    Ok(seed)
}

/// Creates `path` and missing parents readable only by their owner.
pub(crate) fn create_private_dir(path: &Path) -> std::io::Result<()> {
    let mut builder = DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

/// Options for writing a file that, if they create it, is readable only by
/// its owner. Callers choose how it is created.
pub(crate) fn private_file_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
}

/// Writes `bytes` to `path` readable only by its owner, replacing any file
/// there atomically: the bytes go to a temporary file renamed over it.
///
/// # Errors
/// Fails if the directory cannot be created or written.
pub fn replace_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        create_private_dir(parent)?;
    }
    let temporary = path.with_extension("tmp");
    let _ = fs::remove_file(&temporary);
    let mut file = private_file_options().create_new(true).open(&temporary)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&temporary, path)
}

/// Writes a new file readable only by its owner, atomically and never overwriting:
/// the bytes go to a temporary file that is then hard-linked into place.
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let temporary = path.with_extension("tmp");
    let _ = fs::remove_file(&temporary);
    let mut file = private_file_options().create_new(true).open(&temporary)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    let linked = fs::hard_link(&temporary, path);
    fs::remove_file(&temporary)?;
    linked
}

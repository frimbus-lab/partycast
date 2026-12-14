//! The archive format for backups, export and migration (ADR 0010).
//!
//! An archive is a tar stream, compressed with zstd, encrypted with age
//! using a passphrase. Its first member is `manifest.json`; then come a
//! consistent snapshot of `partycast.db`, the files in `keys/` and the files
//! in `blobs/`. `docs/spec/data.md` specifies it. Standard tools read it:
//! `age -d archive | zstd -d | tar -x`.

mod age;
mod digest;
mod export;
mod import;
pub(crate) mod layout;
mod lock;
mod manifest;
mod passphrase;
mod seal;
mod snapshot;
mod verify;

pub use export::{export, export_to};
pub use import::{import, import_from};
pub use lock::{ServerLock, lock_for_migration, lock_for_server};
pub use manifest::{FileEntry, Manifest};
pub use passphrase::{PASSPHRASE_ENV, PASSPHRASE_FILE_ENV, Passphrase, WORK_FACTOR};
pub use verify::{Problem, Verified, verify};

/// The file name extension of an archive, which names its layers.
pub const EXTENSION: &str = "tar.zst.age";

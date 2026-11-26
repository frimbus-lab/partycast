//! `manifest.json`, the first member of every archive (`docs/spec/data.md`).

use std::collections::{BTreeMap, HashSet};

use anyhow::{bail, ensure};
use serde::{Deserialize, Serialize};

use super::layout;

/// The archive format this server writes and reads.
pub const FORMAT_VERSION: u32 = 1;
/// The largest manifest an import reads into memory.
pub const MAX_MANIFEST_BYTES: u64 = 64 * 1024 * 1024;

/// What an archive holds. Readers ignore fields they do not know, so a later
/// version may add fields without changing `formatVersion`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    /// The layout of the archive; see [`FORMAT_VERSION`].
    pub format_version: u32,
    /// The program that wrote it, `partycast-server`.
    pub software: String,
    /// Its version.
    pub software_version: String,
    /// `PRAGMA user_version` of `partycast.db`: how many migrations it has.
    pub schema_version: u32,
    /// The server's fingerprint, from `keys/server.key`.
    pub fingerprint: String,
    /// When the snapshot was taken, in Unix seconds.
    pub created_at: i64,
    /// Rows per table in `partycast.db`.
    pub records: BTreeMap<String, u64>,
    /// Every other member, in archive order.
    pub files: Vec<FileEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    /// The member's path, with `/` separators.
    pub path: String,
    /// Its length in bytes.
    pub size: u64,
    /// Lowercase hex SHA-256 of its content.
    pub sha256: String,
}

impl Manifest {
    /// Checks that this server can import the archive.
    ///
    /// # Errors
    /// Fails if the format or schema is newer than this server's, or the file
    /// list is malformed.
    pub fn check(&self, schema_version: u32) -> anyhow::Result<()> {
        let upgrade = "upgrade partycast-server to import it";
        if self.format_version > FORMAT_VERSION {
            bail!(
                "the archive has format version {}, newer than this server reads ({FORMAT_VERSION}); {upgrade}",
                self.format_version
            );
        }
        ensure!(
            self.format_version >= 1,
            "the archive has no valid format version"
        );
        if self.schema_version > schema_version {
            bail!(
                "the archive's database has schema version {}, newer than this server supports \
                 ({schema_version}); {upgrade}",
                self.schema_version
            );
        }
        self.check_files()
    }

    fn check_files(&self) -> anyhow::Result<()> {
        let mut seen = HashSet::new();
        for file in &self.files {
            ensure!(
                layout::is_member(&file.path),
                "the manifest lists `{}`, which is not part of a server's data",
                file.path
            );
            ensure!(
                layout::is_sha256_hex(&file.sha256),
                "the manifest has no valid SHA-256 for `{}`",
                file.path
            );
            ensure!(
                seen.insert(file.path.as_str()),
                "the manifest lists `{}` twice",
                file.path
            );
        }
        for required in [layout::DATABASE, "keys/server.key"] {
            ensure!(seen.contains(required), "the archive has no `{required}`");
        }
        Ok(())
    }

    /// The entry for member `path`.
    pub fn file(&self, path: &str) -> Option<&FileEntry> {
        self.files.iter().find(|file| file.path == path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(path: &str) -> FileEntry {
        FileEntry {
            path: path.into(),
            size: 1,
            sha256: "0".repeat(64),
        }
    }

    fn manifest() -> Manifest {
        Manifest {
            format_version: FORMAT_VERSION,
            software: "partycast-server".into(),
            software_version: "0.1.0".into(),
            schema_version: 4,
            fingerprint: "f".into(),
            created_at: 0,
            records: BTreeMap::new(),
            files: vec![entry("partycast.db"), entry("keys/server.key")],
        }
    }

    #[test]
    fn accepts_its_own_and_older_versions_only() {
        assert!(manifest().check(4).is_ok());
        assert!(manifest().check(5).is_ok());
        let error = manifest().check(3).unwrap_err().to_string();
        assert!(error.contains("newer"), "{error}");
        let newer_format = Manifest {
            format_version: FORMAT_VERSION + 1,
            ..manifest()
        };
        assert!(
            newer_format
                .check(4)
                .unwrap_err()
                .to_string()
                .contains("newer")
        );
        let no_format = Manifest {
            format_version: 0,
            ..manifest()
        };
        assert!(no_format.check(4).is_err());
    }

    #[test]
    fn file_lists_must_be_complete_valid_and_unique() {
        let cases: [fn(&mut Vec<FileEntry>); 4] = [
            |files| files.push(entry("../etc/passwd")),
            |files| files.push(entry("partycast.db")),
            |files| files[0].sha256 = "xyz".into(),
            |files| {
                files.pop();
            },
        ];
        for change in cases {
            let mut broken = manifest();
            change(&mut broken.files);
            assert!(broken.check(4).is_err(), "{:?}", broken.files);
        }
    }

    #[test]
    fn unknown_fields_are_ignored() {
        let mut json = serde_json::to_value(manifest()).unwrap();
        json["addedLater"] = serde_json::json!(true);
        let parsed: Manifest = serde_json::from_value(json).unwrap();
        assert_eq!(parsed, manifest());
        assert_eq!(parsed.file("partycast.db"), Some(&entry("partycast.db")));
    }
}

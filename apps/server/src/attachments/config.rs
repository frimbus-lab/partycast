//! The host's limits for attachments, `[attachments]` in the configuration
//! (ADR 0025).

use partycast_protocol::AttachmentLimits;
use serde::Deserialize;

const MIB: u64 = 1024 * 1024;

/// Most files one message may carry, whatever the host sets.
pub const MAX_FILES_CEILING: u32 = 20;
/// Largest file a host may allow, in MiB.
pub const MAX_FILE_SIZE_CEILING: u64 = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AttachmentsConfig {
    /// Largest file, in MiB; 0 turns uploads off.
    #[serde(default = "default_max_file_size")]
    pub max_file_size: u64,
    /// Most files one message may carry, 1 to 20.
    #[serde(default = "default_max_files")]
    pub max_files_per_message: u32,
    /// MiB all attachments may take on disk together.
    #[serde(default = "default_quota")]
    pub quota: u64,
}

const fn default_max_file_size() -> u64 {
    25
}

const fn default_max_files() -> u32 {
    10
}

const fn default_quota() -> u64 {
    10 * 1024
}

impl Default for AttachmentsConfig {
    fn default() -> Self {
        Self {
            max_file_size: default_max_file_size(),
            max_files_per_message: default_max_files(),
            quota: default_quota(),
        }
    }
}

impl AttachmentsConfig {
    /// # Errors
    /// Fails when a limit is out of range.
    pub fn validate(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            (1..=MAX_FILES_CEILING).contains(&self.max_files_per_message),
            "attachments.max_files_per_message must be between 1 and {MAX_FILES_CEILING}"
        );
        anyhow::ensure!(
            self.max_file_size <= MAX_FILE_SIZE_CEILING,
            "attachments.max_file_size is in MiB, at most {MAX_FILE_SIZE_CEILING}"
        );
        Ok(())
    }

    /// Whether members may upload at all.
    pub const fn uploads(&self) -> bool {
        self.max_file_size > 0
    }

    pub const fn max_file_bytes(&self) -> u64 {
        self.max_file_size * MIB
    }

    pub const fn quota_bytes(&self) -> u64 {
        self.quota.saturating_mul(MIB)
    }

    /// Pending uploads one member may have: twice what a message carries.
    pub const fn max_pending(&self) -> u32 {
        self.max_files_per_message * 2
    }

    /// What `GET /server` reports.
    pub const fn limits(&self) -> AttachmentLimits {
        AttachmentLimits {
            max_file_size: self.max_file_bytes(),
            max_files_per_message: self.max_files_per_message,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_valid_and_limits_are_out_of_range() {
        let defaults = AttachmentsConfig::default();
        defaults.validate().unwrap();
        assert_eq!(defaults.max_file_bytes(), 25 * MIB);
        assert_eq!(defaults.max_pending(), 20);
        assert!(defaults.uploads());
        let off = AttachmentsConfig {
            max_file_size: 0,
            ..defaults
        };
        off.validate().unwrap();
        assert!(!off.uploads());
        for wrong in [
            AttachmentsConfig {
                max_files_per_message: 0,
                ..defaults
            },
            AttachmentsConfig {
                max_files_per_message: 21,
                ..defaults
            },
            AttachmentsConfig {
                max_file_size: 4097,
                ..defaults
            },
        ] {
            assert!(wrong.validate().is_err(), "{wrong:?}");
        }
    }
}

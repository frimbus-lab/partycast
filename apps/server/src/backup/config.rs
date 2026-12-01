//! The `backup` section of the configuration.

use std::num::NonZeroU32;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;

/// Scheduled backups. They run only when a passphrase is configured through
/// `PARTYCAST_BACKUP_PASSPHRASE` or `PARTYCAST_BACKUP_PASSPHRASE_FILE`.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BackupConfig {
    /// Time between backups, such as `30m`, `24h` or `7d`, or `off`.
    #[serde(default)]
    pub interval: Interval,
    /// How many scheduled backups to keep; older ones are deleted.
    #[serde(default = "default_keep")]
    pub keep: NonZeroU32,
    /// Where backups go. Defaults to `<data_dir>/backups`; a directory on
    /// another disk or volume also survives losing the data directory.
    #[serde(default)]
    pub dir: Option<PathBuf>,
    /// A file holding the passphrase, used when neither
    /// `PARTYCAST_BACKUP_PASSPHRASE` nor `PARTYCAST_BACKUP_PASSPHRASE_FILE`
    /// is set. A path, not the secret, so it may live in the configuration.
    #[serde(default)]
    pub passphrase_file: Option<PathBuf>,
}

impl Default for BackupConfig {
    fn default() -> Self {
        Self {
            interval: Interval::default(),
            keep: default_keep(),
            dir: None,
            passphrase_file: None,
        }
    }
}

impl BackupConfig {
    /// The directory backups are written to.
    pub fn dir(&self, data_dir: &Path) -> PathBuf {
        self.dir.clone().unwrap_or_else(|| data_dir.join("backups"))
    }
}

fn default_keep() -> NonZeroU32 {
    NonZeroU32::new(7).unwrap_or(NonZeroU32::MIN)
}

/// Time between scheduled backups; `None` for `off`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(try_from = "String")]
pub struct Interval(pub Option<Duration>);

impl Default for Interval {
    fn default() -> Self {
        Self(Some(Duration::from_hours(24)))
    }
}

impl TryFrom<String> for Interval {
    type Error = String;

    fn try_from(text: String) -> Result<Self, String> {
        if text == "off" {
            return Ok(Self(None));
        }
        let invalid = || format!("`{text}` is not an interval like 30m, 24h or 7d, or off");
        let unit = match text.chars().last() {
            Some('m') => 60,
            Some('h') => 3600,
            Some('d') => 86_400,
            _ => return Err(invalid()),
        };
        let number: u64 = text[..text.len() - 1].parse().map_err(|_| invalid())?;
        if number == 0 || number > 366 * 86_400 / unit {
            return Err(format!(
                "the backup interval must be between 1m and 366d, not `{text}`"
            ));
        }
        Ok(Self(Some(Duration::from_secs(number * unit))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn intervals_parse() {
        let parse = |text: &str| Interval::try_from(text.to_owned());
        assert_eq!(parse("30m"), Ok(Interval(Some(Duration::from_mins(30)))));
        assert_eq!(parse("24h"), Ok(Interval::default()));
        assert_eq!(
            parse("7d"),
            Ok(Interval(Some(Duration::from_hours(7 * 24))))
        );
        assert_eq!(parse("off"), Ok(Interval(None)));
        for bad in ["", "h", "0h", "-1h", "1.5h", "24", "1w", "367d", "1h "] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_default_directory_is_inside_the_data_directory() {
        let config = BackupConfig::default();
        assert_eq!(config.keep.get(), 7);
        assert_eq!(config.dir(Path::new("/data")), Path::new("/data/backups"));
        let elsewhere = BackupConfig {
            dir: Some("/backups".into()),
            ..config
        };
        assert_eq!(elsewhere.dir(Path::new("/data")), Path::new("/backups"));
    }
}

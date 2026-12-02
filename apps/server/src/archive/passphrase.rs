//! The passphrase an archive is encrypted with. It comes from
//! `PARTYCAST_BACKUP_PASSPHRASE`, from the file `PARTYCAST_BACKUP_PASSPHRASE_FILE`
//! names (Docker and Coolify secrets), or from a prompt on a terminal. It is
//! never logged, printed or shown in `Debug` output.

use std::fmt;
use std::io::IsTerminal;
use std::path::Path;

use age::secrecy::SecretString;
use anyhow::{Context, bail, ensure};
use zeroize::Zeroizing;

/// The variable holding the passphrase itself.
pub const PASSPHRASE_ENV: &str = "PARTYCAST_BACKUP_PASSPHRASE";
/// The variable naming a file that holds the passphrase.
pub const PASSPHRASE_FILE_ENV: &str = "PARTYCAST_BACKUP_PASSPHRASE_FILE";

/// The scrypt work factor archives are encrypted with: `N = 2^18`, which
/// needs 256 MiB of memory and about a second of work on a small server.
/// age would calibrate it to the host instead, and on a fast host that
/// costs more memory than a container may have.
pub const WORK_FACTOR: u8 = 18;

#[derive(Clone)]
pub struct Passphrase {
    secret: SecretString,
    work_factor: Option<u8>,
}

impl fmt::Debug for Passphrase {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Passphrase(<redacted>)")
    }
}

impl Passphrase {
    /// # Errors
    /// Fails if `text` is empty.
    pub fn new(text: String) -> anyhow::Result<Self> {
        let text = Zeroizing::new(text);
        ensure!(!text.is_empty(), "the backup passphrase is empty");
        Ok(Self {
            secret: SecretString::from(text.as_str()),
            work_factor: None,
        })
    }

    /// Sets the scrypt work factor (`N = 2^log_n`) archives are encrypted with,
    /// instead of [`WORK_FACTOR`]. Tests use a low factor to stay fast; the
    /// server and the CLI never set it.
    #[doc(hidden)]
    #[must_use]
    pub fn with_work_factor(mut self, log_n: u8) -> Self {
        self.work_factor = Some(log_n);
        self
    }

    pub(crate) fn recipient(&self) -> age::scrypt::Recipient {
        let mut recipient = age::scrypt::Recipient::new(self.secret.clone());
        recipient.set_work_factor(self.work_factor.unwrap_or(WORK_FACTOR));
        recipient
    }

    /// An identity that accepts archives up to work factor `max`.
    pub(crate) fn identity(&self, max: u8) -> age::scrypt::Identity {
        let mut identity = age::scrypt::Identity::new(self.secret.clone());
        identity.set_max_work_factor(max);
        identity
    }

    /// Reads the passphrase from the environment, through `lookup`.
    /// `Ok(None)`: neither variable is set.
    ///
    /// # Errors
    /// Fails if both variables are set, or the file is unreadable or empty.
    pub fn from_env(lookup: impl Fn(&str) -> Option<String>) -> anyhow::Result<Option<Self>> {
        let direct = lookup(PASSPHRASE_ENV).filter(|value| !value.is_empty());
        let file = lookup(PASSPHRASE_FILE_ENV).filter(|value| !value.is_empty());
        match (direct, file) {
            (Some(_), Some(_)) => {
                bail!("set {PASSPHRASE_ENV} or {PASSPHRASE_FILE_ENV}, not both")
            }
            (Some(text), None) => Self::new(text).map(Some),
            (None, Some(path)) => read_file(Path::new(&path)).map(Some),
            (None, None) => Ok(None),
        }
    }

    /// The passphrase from the environment through `lookup` or, when neither
    /// variable is set, from `file`: the configuration's
    /// `backup.passphrase_file`.
    ///
    /// # Errors
    /// As [`Self::from_env`], or if `file` is unreadable or empty.
    pub fn configured(
        file: Option<&Path>,
        lookup: impl Fn(&str) -> Option<String>,
    ) -> anyhow::Result<Option<Self>> {
        if let Some(passphrase) = Self::from_env(lookup)? {
            return Ok(Some(passphrase));
        }
        file.map(read_file).transpose()
    }

    /// The passphrase from the process environment, from `file` (as
    /// [`Self::configured`]) or, failing both, a prompt on the terminal.
    /// `confirm` asks twice, for a new archive.
    ///
    /// # Errors
    /// Fails if the environment is invalid, there is no terminal to ask on, or
    /// the two entries differ.
    pub fn for_command(file: Option<&Path>, confirm: bool) -> anyhow::Result<Self> {
        if let Some(passphrase) = Self::configured(file, |name| std::env::var(name).ok())? {
            return Ok(passphrase);
        }
        ensure!(
            std::io::stdin().is_terminal(),
            "no backup passphrase: set {PASSPHRASE_ENV}, {PASSPHRASE_FILE_ENV} or \
             backup.passphrase_file, or run the command in a terminal to type it"
        );
        prompt(confirm)
    }

    #[cfg(test)]
    pub(crate) fn expose(&self) -> &str {
        use age::secrecy::ExposeSecret;
        self.secret.expose_secret()
    }
}

/// Reads a passphrase file, dropping one trailing line break.
fn read_file(path: &Path) -> anyhow::Result<Passphrase> {
    let text = Zeroizing::new(
        std::fs::read_to_string(path)
            .with_context(|| format!("cannot read {PASSPHRASE_FILE_ENV} ({})", path.display()))?,
    );
    let line = text.strip_suffix('\n').map_or(text.as_str(), |rest| {
        rest.strip_suffix('\r').unwrap_or(rest)
    });
    Passphrase::new(line.to_owned())
        .with_context(|| format!("{PASSPHRASE_FILE_ENV} ({}) is empty", path.display()))
}

fn prompt(confirm: bool) -> anyhow::Result<Passphrase> {
    let ask = |label: &str| rpassword::prompt_password(label).map(Zeroizing::new);
    let first = ask("Backup passphrase: ").context("cannot read the passphrase")?;
    if confirm {
        let second = ask("Repeat it: ").context("cannot read the passphrase")?;
        ensure!(
            first.as_bytes() == second.as_bytes(),
            "the passphrases differ"
        );
    }
    Passphrase::new(first.to_string())
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn lookup(vars: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let vars: HashMap<String, String> = vars
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |name| vars.get(name).cloned()
    }

    #[test]
    fn the_variable_wins_and_none_means_off() {
        let found = Passphrase::from_env(lookup(&[(PASSPHRASE_ENV, "throwaway")])).unwrap();
        assert_eq!(found.unwrap().expose(), "throwaway");
        assert!(Passphrase::from_env(lookup(&[])).unwrap().is_none());
        assert!(
            Passphrase::from_env(lookup(&[(PASSPHRASE_ENV, "")]))
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn a_file_loses_one_line_break() {
        let dir = tempfile::tempdir().unwrap();
        for (content, expected) in [("a b\n", "a b"), ("x\r\n", "x"), ("y\n\n", "y\n")] {
            let path = dir.path().join("secret");
            std::fs::write(&path, content).unwrap();
            let vars = [(PASSPHRASE_FILE_ENV, path.to_str().unwrap())];
            let found = Passphrase::from_env(lookup(&vars)).unwrap().unwrap();
            assert_eq!(found.expose(), expected);
        }
    }

    #[test]
    fn conflicts_missing_and_empty_files_are_errors() {
        let dir = tempfile::tempdir().unwrap();
        let empty = dir.path().join("empty");
        std::fs::write(&empty, "\n").unwrap();
        let missing = dir.path().join("missing");
        for vars in [
            vec![(PASSPHRASE_ENV, "a"), (PASSPHRASE_FILE_ENV, "b")],
            vec![(PASSPHRASE_FILE_ENV, empty.to_str().unwrap())],
            vec![(PASSPHRASE_FILE_ENV, missing.to_str().unwrap())],
        ] {
            assert!(Passphrase::from_env(lookup(&vars)).is_err(), "{vars:?}");
        }
    }

    #[test]
    fn the_environment_wins_over_the_configured_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("passphrase");
        std::fs::write(&file, "from-file\n").unwrap();
        let found = Passphrase::configured(Some(&file), lookup(&[])).unwrap();
        assert_eq!(found.unwrap().expose(), "from-file");
        let found = Passphrase::configured(Some(&file), lookup(&[(PASSPHRASE_ENV, "env")]));
        assert_eq!(found.unwrap().unwrap().expose(), "env");
        assert!(Passphrase::configured(None, lookup(&[])).unwrap().is_none());
        let missing = dir.path().join("missing");
        assert!(Passphrase::configured(Some(&missing), lookup(&[])).is_err());
    }

    #[test]
    fn debug_output_hides_it() {
        let passphrase = Passphrase::new("hunter2-throwaway".into()).unwrap();
        assert!(!format!("{passphrase:?}").contains("hunter2"));
    }
}

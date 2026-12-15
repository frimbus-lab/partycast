//! Where configuration comes from: an optional TOML file, overridden by
//! `PARTYCAST_*` environment variables.
//!
//! `PARTYCAST_SERVER_NAME` sets `server_name`, and `__` separates the keys of
//! a section: `PARTYCAST_BACKUP__KEEP` sets `keep` in `[backup]`. What a
//! variable's text means is in [`value`](super::value).

use std::fmt;
use std::path::Path;

use anyhow::{Context, anyhow};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use toml::map::Entry;
use toml::{Table, Value};

use super::value::loose;

const PREFIX: &str = "PARTYCAST_";

/// Variables with the prefix that are not configuration keys:
/// `PARTYCAST_CONFIG` names the file itself and is read by the CLI, and the
/// backup passphrase is a secret read only where it is needed.
const NOT_KEYS: [&str; 3] = ["config", "backup_passphrase", "backup_passphrase_file"];

/// Environment variables, by name. They may hold secrets, so there is no
/// `Debug` output.
#[derive(Clone, Default)]
pub struct Variables(Vec<(String, String)>);

impl Variables {
    /// The variables of this process.
    pub fn of_process() -> Self {
        std::env::vars_os()
            .map(|(name, value)| (lossy(&name), lossy(&value)))
            .collect()
    }
}

fn lossy(text: &std::ffi::OsStr) -> String {
    text.to_string_lossy().into_owned()
}

impl<N: Into<String>, V: Into<String>> FromIterator<(N, V)> for Variables {
    fn from_iter<I: IntoIterator<Item = (N, V)>>(variables: I) -> Self {
        let pairs = variables.into_iter();
        Self(
            pairs
                .map(|(name, value)| (name.into(), value.into()))
                .collect(),
        )
    }
}

/// The configuration key a variable sets, as a path: `PARTYCAST_BACKUP__KEEP`
/// sets `["backup", "keep"]`. `None` for a variable that sets none.
fn key(name: &str) -> Option<Vec<String>> {
    let (prefix, key) = name.trim().split_at_checked(PREFIX.len())?;
    let key = key.trim().to_ascii_lowercase();
    if !prefix.eq_ignore_ascii_case(PREFIX) || NOT_KEYS.contains(&key.as_str()) {
        return None;
    }
    let path: Vec<String> = (key.replace("__", ".").split('.'))
        .map(str::to_owned)
        .collect();
    path.iter().all(|part| !part.is_empty()).then_some(path)
}

/// Puts every entry of `from` into `into`. Two tables under one key are
/// merged; any other value replaces what was there.
fn merge(into: &mut Table, from: Table) {
    for (key, value) in from {
        match into.entry(key) {
            Entry::Vacant(entry) => {
                entry.insert(value);
            }
            Entry::Occupied(mut entry) => match (entry.get_mut(), value) {
                (Value::Table(into), Value::Table(from)) => merge(into, from),
                (existing, value) => *existing = value,
            },
        }
    }
}

/// The configuration as written, before it is checked.
pub struct Sources {
    table: Table,
    /// The file's name, for errors.
    file: Option<String>,
    /// The keys variables set, such as `backup.keep`, and the variables.
    set_by: Vec<(String, String)>,
}

impl Sources {
    /// The file at `path`, if given, overridden by `variables`.
    ///
    /// # Errors
    /// Fails when the file cannot be read or is not TOML.
    pub fn read(path: Option<&Path>, variables: &Variables) -> anyhow::Result<Self> {
        let Some(path) = path else {
            return Self::merged(None, variables);
        };
        let name = path.display().to_string();
        let text = std::fs::read_to_string(path).with_context(|| format!("cannot read {name}"))?;
        Self::merged(Some((&name, &text)), variables)
    }

    /// The text of a file alone, called `name` in errors.
    ///
    /// # Errors
    /// Fails when the text is not TOML.
    pub fn of_text(name: &str, text: &str) -> anyhow::Result<Self> {
        Self::merged(Some((name, text)), &Variables::default())
    }

    /// The text of a file and its name, if given, overridden by `variables`.
    ///
    /// # Errors
    /// Fails when the text is not TOML.
    pub fn merged(file: Option<(&str, &str)>, variables: &Variables) -> anyhow::Result<Self> {
        let mut table = file.map(parsed).transpose()?.unwrap_or_default();
        let mut set: Vec<_> = (variables.0.iter())
            .filter_map(|(name, value)| Some((key(name)?, name, value)))
            .collect();
        // A section before its keys, so that the more specific variable wins.
        set.sort();
        let mut set_by = Vec::new();
        for (path, name, value) in set {
            let nested = (path.iter().rev()).fold(loose(value), |value, key| {
                Value::Table(Table::from_iter([(key.clone(), value)]))
            });
            if let Value::Table(nested) = nested {
                merge(&mut table, nested);
            }
            set_by.push((path.join("."), name.clone()));
        }
        Ok(Self {
            table,
            file: file.map(|(name, _)| name.to_owned()),
            set_by,
        })
    }

    /// Reads the configuration as a `T`.
    ///
    /// # Errors
    /// Fails when a key is unknown or missing or a value is not valid, and
    /// names the key and the file or variable that set it.
    pub fn parse<T: DeserializeOwned>(&self) -> anyhow::Result<T> {
        serde_path_to_error::deserialize(self.table.clone()).map_err(|error| {
            let Problem { key, message } = Problem::of(&error);
            match key.as_deref().map(|key| (key, self.source(key, &message))) {
                Some((key, Some(source))) => anyhow!("{key} ({source}): {message}"),
                Some((key, None)) => anyhow!("{key}: {message}"),
                None => anyhow!("{message}"),
            }
        })
    }

    /// Where the value of `key` was written, unless the problem is that it
    /// was written nowhere.
    fn source(&self, key: &str, message: &str) -> Option<String> {
        if message.starts_with(MISSING) {
            return None;
        }
        let variable = (self.set_by.iter()).find(|(set, _)| related(set, key));
        variable
            .map(|(_, name)| format!("set by {name}"))
            .or_else(|| self.file.as_ref().map(|file| format!("in {file}")))
    }
}

/// A file's text as a table. An error says where, but does not quote the
/// line: it may hold a secret, and errors are logged.
fn parsed((name, text): (&str, &str)) -> anyhow::Result<Table> {
    text.parse().map_err(|error: toml::de::Error| {
        let start = error.span().map_or(0, |span| span.start);
        let before = text.get(..start).unwrap_or(text);
        let line = before.matches('\n').count() + 1;
        let column = before
            .rsplit('\n')
            .next()
            .map_or(0, |last| last.chars().count())
            + 1;
        let message = error.message();
        anyhow!("{name} is not valid TOML: line {line}, column {column}: {message}")
    })
}

/// Whether one key is the other or holds it: `backup` holds `backup.keep`,
/// and `access` holds `access[0]`.
fn related(one: &str, other: &str) -> bool {
    let holds = |outer: &str, inner: &str| {
        inner
            .strip_prefix(outer)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(['.', '[']))
    };
    holds(one, other) || holds(other, one)
}

/// How an error starts when a required key was not written.
const MISSING: &str = "missing field";

/// What is wrong with a value, and the key it is the value of.
struct Problem {
    key: Option<String>,
    message: String,
}

impl Problem {
    /// Takes apart an error from a table.
    fn of(error: &serde_path_to_error::Error<toml::de::Error>) -> Self {
        let path = error.path().to_string();
        Self {
            // The path of the table itself, which a missing key is reported at.
            key: (path != ".").then_some(path),
            message: error.inner().message().to_owned(),
        }
    }
}

/// A configuration section kept as written until it is needed, so that a
/// section a server does not use is never checked. Never shown in `Debug`
/// output, since it may hold secrets.
#[derive(Clone, Default, Deserialize)]
#[serde(transparent)]
pub struct Unparsed(Option<Value>);

impl Unparsed {
    pub fn is_present(&self) -> bool {
        self.0.is_some()
    }

    /// The section as a `T`, if it was written.
    ///
    /// # Errors
    /// Fails when a key is unknown or missing or a value is not valid.
    pub(super) fn parse<T: DeserializeOwned>(&self) -> anyhow::Result<Option<T>> {
        let parsed = self.0.clone().map(serde_path_to_error::deserialize);
        parsed.transpose().map_err(|error| {
            let Problem { key, message } = Problem::of(&error);
            key.map_or_else(|| anyhow!("{message}"), |key| anyhow!("{key}: {message}"))
        })
    }
}

impl fmt::Debug for Unparsed {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(if self.is_present() {
            "Unparsed(<redacted>)"
        } else {
            "None"
        })
    }
}

#[cfg(test)]
mod tests;

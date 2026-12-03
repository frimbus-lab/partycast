//! `partycast-server password set` and `password remove`: the host changes
//! the server password from the command line. The password is read from a
//! prompt or standard input, never from an argument, so it stays out of
//! shell history and the process list.

use std::io::{BufRead, IsTerminal};
use std::path::Path;

use anyhow::{Context, ensure};
use partycast_protocol::Role;
use zeroize::Zeroizing;

use super::{MAX_CHARS, MIN_CHARS, Password, store};
use crate::db::{self, Database};

/// Asks for the new password twice on a terminal, or reads its first line
/// from standard input otherwise (`partycast-server password set < file`).
///
/// # Errors
/// Fails when nothing can be read, the two entries differ, or the password
/// breaks the rules.
pub fn read_new() -> anyhow::Result<Password> {
    let text = if std::io::stdin().is_terminal() {
        let ask = |label: &str| rpassword::prompt_password(label).map(Zeroizing::new);
        let first = ask("Server password: ").context("cannot read the password")?;
        let second = ask("Repeat it: ").context("cannot read the password")?;
        ensure!(
            first.as_bytes() == second.as_bytes(),
            "the passwords differ"
        );
        first
    } else {
        first_line(&mut std::io::stdin().lock())?
    };
    Password::new(&text)
        .with_context(|| format!("the password must be {MIN_CHARS} to {MAX_CHARS} characters"))
}

/// The first line of `input`, without its line break.
fn first_line(input: &mut dyn BufRead) -> anyhow::Result<Zeroizing<String>> {
    let mut line = Zeroizing::new(String::new());
    input
        .read_line(&mut line)
        .context("cannot read the password from standard input")?;
    let trimmed = line.strip_suffix('\n').unwrap_or(&line);
    Ok(Zeroizing::new(
        trimmed.strip_suffix('\r').unwrap_or(trimmed).to_owned(),
    ))
}

/// Sets the password of the server in `data_dir`, with `role` if given, and
/// returns the role it grants. Safe next to a running server.
///
/// # Errors
/// Fails if there is no database, it needs migrating, or hashing fails.
pub async fn set(data_dir: &Path, password: Password, role: Option<Role>) -> anyhow::Result<Role> {
    let db = Database::open_existing(data_dir)?;
    let hash = tokio::task::spawn_blocking(move || super::hash(&password))
        .await
        .context("hashing failed")??;
    db.call(move |connection| {
        let transaction = connection.transaction()?;
        let role = store::set(&transaction, (&hash, role), None, db::unix_time())?;
        transaction.commit()?;
        Ok::<_, anyhow::Error>(role)
    })
    .await
}

/// Removes the password of the server in `data_dir`. Returns whether one
/// was set.
///
/// # Errors
/// Fails if there is no database or it needs migrating.
pub async fn remove(data_dir: &Path) -> anyhow::Result<bool> {
    let db = Database::open_existing(data_dir)?;
    db.call(move |connection| {
        let transaction = connection.transaction()?;
        let removed = store::remove(&transaction, None, db::unix_time())?;
        transaction.commit()?;
        Ok::<_, anyhow::Error>(removed)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn standard_input_gives_its_first_line() {
        for (input, expected) in [
            ("correct horse\n", "correct horse"),
            ("correct horse\r\nmore", "correct horse"),
            ("no newline", "no newline"),
        ] {
            let line = first_line(&mut input.as_bytes()).unwrap();
            assert_eq!(line.as_str(), expected);
        }
    }
}

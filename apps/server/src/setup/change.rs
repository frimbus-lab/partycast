//! A step's changes to the host: stated before they are made, made only
//! with the host's consent, and when declined or failed, replaced by what
//! to do by hand.

use std::fmt::Write as _;
use std::path::PathBuf;

use crate::hosting::host::Host;

use super::prompt::Prompter;

/// One change to the host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// Writes a file with a mode, then gives it an owner (`user:group`).
    Write {
        path: PathBuf,
        contents: String,
        mode: u32,
        owner: Option<String>,
        /// Holds a secret, so its contents are never shown.
        secret: bool,
    },
    /// Runs a command.
    Run(Vec<String>),
}

impl Action {
    pub fn run(words: &[&str]) -> Self {
        Self::Run(words.iter().map(|&word| word.to_owned()).collect())
    }

    /// A command from a line of words separated by spaces, none of which
    /// contains a space itself.
    pub fn words(line: &str) -> Self {
        Self::Run(line.split_whitespace().map(str::to_owned).collect())
    }

    /// How the host reads it: a command line, or what is written where.
    pub fn describe(&self) -> String {
        match self {
            Self::Run(words) => format!("run    {}", words.join(" ")),
            Self::Write {
                path,
                contents,
                mode,
                owner,
                secret,
            } => {
                let owner = owner
                    .as_deref()
                    .map_or_else(String::new, |owner| format!(", owner {owner}"));
                let mut text = format!("write  {} (mode {mode:04o}{owner})", path.display());
                if !secret && contents.lines().count() <= 60 {
                    for line in contents.lines() {
                        let _ = write!(text, "\n         | {line}");
                    }
                }
                text
            }
        }
    }

    fn apply(&self, host: &dyn Host) -> anyhow::Result<()> {
        match self {
            Self::Run(words) => {
                let (program, args) = words
                    .split_first()
                    .ok_or_else(|| anyhow::anyhow!("empty command"))?;
                let args: Vec<&str> = args.iter().map(String::as_str).collect();
                let ran = host.run(program, &args)?;
                anyhow::ensure!(
                    ran.success,
                    "`{}` failed: {}",
                    words.join(" "),
                    ran.stderr.trim()
                );
                Ok(())
            }
            Self::Write {
                path,
                contents,
                mode,
                owner,
                ..
            } => {
                host.write(path, contents, *mode)?;
                if let Some(owner) = owner {
                    let path = path.to_string_lossy();
                    Self::run(&["chown", owner, &path]).apply(host)?;
                }
                Ok(())
            }
        }
    }
}

/// What one step would change.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    /// What and why, in a sentence or two.
    pub summary: String,
    pub actions: Vec<Action>,
    /// What to do by hand if the step is declined or fails.
    pub manual: String,
}

impl Change {
    /// A change whose manual steps are its own commands.
    pub fn new(summary: String, actions: Vec<Action>) -> Self {
        Self {
            summary,
            manual: by_hand(&actions),
            actions,
        }
    }
}

/// What became of a change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Applied,
    Declined,
    Failed,
    /// Only shown: `--dry-run`.
    Shown,
}

/// States `change`, asks for consent and applies it, or says what to do
/// by hand.
pub fn offer(
    change: &Change,
    host: &dyn Host,
    prompter: &mut dyn Prompter,
    dry_run: bool,
) -> Outcome {
    prompter.say(&change.summary);
    for action in &change.actions {
        prompter.say(&format!("  {}", action.describe()));
    }
    if dry_run {
        return Outcome::Shown;
    }
    if !prompter
        .confirm("Make these changes?", true)
        .unwrap_or(false)
    {
        prompter.say(&format!(
            "Skipped. To do it by hand:\n{}",
            indent(&change.manual)
        ));
        return Outcome::Declined;
    }
    for action in &change.actions {
        if let Err(error) = action.apply(host) {
            prompter.say(&format!(
                "Failed: {error:#}\nTo finish by hand:\n{}",
                indent(&change.manual)
            ));
            return Outcome::Failed;
        }
    }
    Outcome::Applied
}

/// The commands of `actions`, as a host would type them.
pub fn by_hand(actions: &[Action]) -> String {
    actions
        .iter()
        .map(|action| match action {
            Action::Run(words) => words.join(" "),
            Action::Write {
                path, mode, owner, ..
            } => {
                let owner = owner
                    .as_deref()
                    .map_or_else(String::new, |owner| format!(" and `chown {owner}`"));
                format!(
                    "write {} as shown above, with mode {mode:04o}{owner}",
                    path.display()
                )
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn indent(text: &str) -> String {
    text.lines()
        .map(|line| format!("  {line}"))
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hosting::fake::FakeHost;
    use crate::setup::prompt::Scripted;

    fn change() -> Change {
        let actions = vec![
            Action::Write {
                path: "/etc/partycast/backup-passphrase".into(),
                contents: "hunter2-throwaway".into(),
                mode: 0o640,
                owner: Some("root:partycast".into()),
                secret: true,
            },
            Action::run(&["ufw", "allow", "443/tcp"]),
        ];
        Change {
            summary: "Opens HTTPS.".into(),
            manual: by_hand(&actions),
            actions,
        }
    }

    #[test]
    fn applies_with_consent() {
        let host = FakeHost::root_with(&[]);
        let mut prompter = Scripted::replying(&["y"]);
        assert_eq!(
            offer(&change(), &host, &mut prompter, false),
            Outcome::Applied
        );
        assert_eq!(
            host.commands(),
            [
                "chown root:partycast /etc/partycast/backup-passphrase",
                "ufw allow 443/tcp"
            ]
        );
        assert_eq!(
            host.file("/etc/partycast/backup-passphrase").unwrap().1,
            0o640
        );
        assert!(
            !prompter.transcript().contains("hunter2"),
            "secrets are never shown"
        );
    }

    #[test]
    fn declining_changes_nothing_and_says_what_to_do() {
        let host = FakeHost::root_with(&[]);
        let mut prompter = Scripted::replying(&["n"]);
        assert_eq!(
            offer(&change(), &host, &mut prompter, false),
            Outcome::Declined
        );
        assert_eq!(host.commands(), Vec::<String>::new());
        assert!(prompter.transcript().contains("ufw allow 443/tcp"));
    }

    #[test]
    fn a_failure_stops_the_step_with_the_manual_steps() {
        let host = FakeHost::root_with(&[]).fail("ufw allow 443/tcp", "ERROR: problem");
        let mut prompter = Scripted::replying(&["y"]);
        assert_eq!(
            offer(&change(), &host, &mut prompter, false),
            Outcome::Failed
        );
        assert!(prompter.transcript().contains("ERROR: problem"));
    }

    #[test]
    fn a_dry_run_only_shows() {
        let host = FakeHost::root_with(&[]);
        let mut prompter = Scripted::replying(&[]);
        assert_eq!(offer(&change(), &host, &mut prompter, true), Outcome::Shown);
        assert_eq!(host.commands(), Vec::<String>::new());
    }
}

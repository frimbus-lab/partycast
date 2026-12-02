//! How `setup` talks to the host: questions and consent on a terminal, or
//! answers given in advance for unattended runs such as cloud-init.

use std::collections::VecDeque;
use std::io::{BufRead, Write};

use anyhow::{Context, bail};

/// Asks the host, or answers for them.
pub trait Prompter {
    /// Shows `text`.
    fn say(&mut self, text: &str);
    /// Asks `question`; an empty answer takes `default`.
    ///
    /// # Errors
    /// Fails when there is no answer and no default.
    fn ask(&mut self, question: &str, default: Option<&str>) -> anyhow::Result<String>;
    /// Asks for consent; an empty answer takes `default`.
    ///
    /// # Errors
    /// Fails when the terminal closes.
    fn confirm(&mut self, question: &str, default: bool) -> anyhow::Result<bool>;
    /// Whether a person is answering.
    fn interactive(&self) -> bool;
}

/// A person at a terminal.
#[derive(Debug, Default)]
pub struct Terminal;

impl Terminal {
    fn line(prompt: &str) -> anyhow::Result<String> {
        print!("{prompt}");
        std::io::stdout().flush()?;
        let mut line = String::new();
        let read = std::io::stdin().lock().read_line(&mut line)?;
        if read == 0 {
            bail!("the terminal closed; run setup again, or give --answers and --yes");
        }
        Ok(line.trim().to_owned())
    }
}

impl Prompter for Terminal {
    fn say(&mut self, text: &str) {
        println!("{text}");
    }

    fn ask(&mut self, question: &str, default: Option<&str>) -> anyhow::Result<String> {
        loop {
            let prompt = match default {
                Some(default) => format!("{question} [{default}]: "),
                None => format!("{question}: "),
            };
            let answer = Self::line(&prompt)?;
            match (answer.is_empty(), default) {
                (false, _) => return Ok(answer),
                (true, Some(default)) => return Ok(default.to_owned()),
                (true, None) => println!("An answer is needed."),
            }
        }
    }

    fn confirm(&mut self, question: &str, default: bool) -> anyhow::Result<bool> {
        let hint = if default { "Y/n" } else { "y/N" };
        loop {
            match Self::line(&format!("{question} [{hint}]: "))?
                .to_lowercase()
                .as_str()
            {
                "" => return Ok(default),
                "y" | "yes" => return Ok(true),
                "n" | "no" => return Ok(false),
                _ => println!("Answer y or n."),
            }
        }
    }

    fn interactive(&self) -> bool {
        true
    }
}

/// Unattended: every question needs an answer given in advance, and every
/// step has the host's consent, given with `--yes`.
#[derive(Debug, Default)]
pub struct Unattended;

impl Prompter for Unattended {
    fn say(&mut self, text: &str) {
        println!("{text}");
    }

    fn ask(&mut self, question: &str, default: Option<&str>) -> anyhow::Result<String> {
        default
            .map(str::to_owned)
            .with_context(|| format!("unattended setup needs an answer to \"{question}\""))
    }

    fn confirm(&mut self, _question: &str, _default: bool) -> anyhow::Result<bool> {
        Ok(true)
    }

    fn interactive(&self) -> bool {
        false
    }
}

/// For tests: replies in order, and everything said.
#[derive(Debug, Default)]
pub struct Scripted {
    pub replies: VecDeque<String>,
    pub said: Vec<String>,
}

impl Scripted {
    pub fn replying(replies: &[&str]) -> Self {
        Self {
            replies: replies.iter().map(|&reply| reply.to_owned()).collect(),
            said: Vec::new(),
        }
    }

    pub fn transcript(&self) -> String {
        self.said.join("\n")
    }
}

impl Prompter for Scripted {
    fn say(&mut self, text: &str) {
        self.said.push(text.to_owned());
    }

    fn ask(&mut self, question: &str, default: Option<&str>) -> anyhow::Result<String> {
        self.said.push(format!("? {question}"));
        let reply = self.replies.pop_front().context("no scripted reply left")?;
        Ok(if reply.is_empty() {
            default.unwrap_or_default().to_owned()
        } else {
            reply
        })
    }

    fn confirm(&mut self, question: &str, default: bool) -> anyhow::Result<bool> {
        self.said.push(format!("? {question}"));
        let reply = self.replies.pop_front().context("no scripted reply left")?;
        Ok(match reply.as_str() {
            "" => default,
            other => other == "y",
        })
    }

    fn interactive(&self) -> bool {
        true
    }
}

impl<T: Write> Prompter for Writer<T> {
    fn say(&mut self, text: &str) {
        let _ = writeln!(self.0, "{text}");
    }

    fn ask(&mut self, question: &str, default: Option<&str>) -> anyhow::Result<String> {
        Unattended.ask(question, default)
    }

    fn confirm(&mut self, _question: &str, _default: bool) -> anyhow::Result<bool> {
        Ok(true)
    }

    fn interactive(&self) -> bool {
        false
    }
}

/// Unattended, writing to any writer.
#[derive(Debug)]
pub struct Writer<T>(pub T);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unattended_takes_defaults_and_consents() {
        assert_eq!(Unattended.ask("Mode", Some("acme")).unwrap(), "acme");
        let error = Unattended.ask("Hostname", None).unwrap_err();
        assert!(error.to_string().contains("\"Hostname\""), "{error}");
        assert!(Unattended.confirm("Make these changes?", false).unwrap());
        assert!(!Unattended.interactive());
    }

    #[test]
    fn a_writer_records_what_is_said() {
        let mut writer = Writer(Vec::new());
        writer.say("hello");
        assert_eq!(writer.ask("Mode", Some("proxy")).unwrap(), "proxy");
        assert!(writer.confirm("Go?", false).unwrap() && !writer.interactive());
        assert_eq!(writer.0, b"hello\n");
    }

    #[test]
    fn scripted_replies_in_order_and_defaults_on_empty() {
        let mut scripted = Scripted::replying(&["", "n", "x"]);
        assert_eq!(scripted.ask("Mode", Some("acme")).unwrap(), "acme");
        assert!(!scripted.confirm("Go?", true).unwrap());
        assert!(
            !scripted.confirm("Again?", true).unwrap(),
            "anything but y declines"
        );
        assert!(scripted.ask("More", None).is_err(), "no reply left");
        assert!(scripted.interactive());
    }
}

//! A host for tests: answers commands from a script, and records every
//! command run and file written instead of touching the machine.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use super::host::{Host, Ran};

#[derive(Debug, Default)]
pub struct FakeHost {
    /// Programs on `PATH`.
    pub programs: Vec<&'static str>,
    /// Answers by command line (`program arg arg`); others succeed silently.
    pub answers: BTreeMap<String, Ran>,
    /// Command lines that fail to start.
    pub broken: Vec<String>,
    pub files: RefCell<BTreeMap<PathBuf, (String, u32)>>,
    pub ran: RefCell<Vec<String>>,
    pub root: bool,
    pub systemd: bool,
}

impl FakeHost {
    /// A root shell on a systemd machine with `programs`.
    pub fn root_with(programs: &[&'static str]) -> Self {
        Self {
            programs: programs.to_vec(),
            root: true,
            systemd: true,
            ..Self::default()
        }
    }

    /// Makes `command` print `stdout` and succeed.
    #[must_use]
    pub fn answer(mut self, command: &str, stdout: &str) -> Self {
        let ran = Ran {
            success: true,
            stdout: stdout.to_owned(),
            stderr: String::new(),
        };
        self.answers.insert(command.to_owned(), ran);
        self
    }

    /// Makes `command` fail with `stderr`.
    #[must_use]
    pub fn fail(mut self, command: &str, stderr: &str) -> Self {
        let ran = Ran {
            success: false,
            stdout: String::new(),
            stderr: stderr.to_owned(),
        };
        self.answers.insert(command.to_owned(), ran);
        self
    }

    /// Adds a file, as if it existed.
    #[must_use]
    pub fn with_file(self, path: &str, contents: &str) -> Self {
        self.files
            .borrow_mut()
            .insert(path.into(), (contents.to_owned(), 0o644));
        self
    }

    pub fn commands(&self) -> Vec<String> {
        self.ran.borrow().clone()
    }

    pub fn file(&self, path: &str) -> Option<(String, u32)> {
        self.files.borrow().get(Path::new(path)).cloned()
    }
}

impl Host for FakeHost {
    fn run(&self, program: &str, args: &[&str]) -> anyhow::Result<Ran> {
        let line = std::iter::once(program)
            .chain(args.iter().copied())
            .collect::<Vec<_>>()
            .join(" ");
        self.ran.borrow_mut().push(line.clone());
        anyhow::ensure!(!self.broken.contains(&line), "cannot run {program}");
        Ok(self.answers.get(&line).cloned().unwrap_or(Ran {
            success: true,
            ..Ran::default()
        }))
    }

    fn which(&self, program: &str) -> Option<PathBuf> {
        self.programs
            .contains(&program)
            .then(|| PathBuf::from("/usr/bin").join(program))
    }

    fn read(&self, path: &Path) -> Option<String> {
        self.files
            .borrow()
            .get(path)
            .map(|(contents, _)| contents.clone())
    }

    fn write(&self, path: &Path, contents: &str, mode: u32) -> anyhow::Result<()> {
        self.files
            .borrow_mut()
            .insert(path.to_owned(), (contents.to_owned(), mode));
        Ok(())
    }

    fn is_root(&self) -> bool {
        self.root
    }

    fn has_systemd(&self) -> bool {
        self.systemd
    }
}

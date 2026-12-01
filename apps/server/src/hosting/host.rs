//! The side effects `setup` may have and the facts `doctor` reads from the
//! host, behind a trait so that both are tested with a fake host.

use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::Context;

/// What a command printed, and whether it succeeded.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Ran {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

/// The machine `setup` configures and `doctor` inspects.
pub trait Host {
    /// Runs `program` with `args` and waits for it.
    ///
    /// # Errors
    /// Fails if the program cannot be started.
    fn run(&self, program: &str, args: &[&str]) -> anyhow::Result<Ran>;
    /// Where `program` is on `PATH`, if it is.
    fn which(&self, program: &str) -> Option<PathBuf>;
    /// The file at `path`, if it exists and is text.
    fn read(&self, path: &Path) -> Option<String>;
    /// Replaces the file at `path` with `contents` and gives it `mode`.
    ///
    /// # Errors
    /// Fails if the file cannot be written.
    fn write(&self, path: &Path, contents: &str, mode: u32) -> anyhow::Result<()>;
    /// Whether this process runs as root.
    fn is_root(&self) -> bool;
    /// Whether systemd manages this machine.
    fn has_systemd(&self) -> bool;
}

/// This machine.
#[derive(Debug, Clone, Copy, Default)]
pub struct RealHost;

impl Host for RealHost {
    fn run(&self, program: &str, args: &[&str]) -> anyhow::Result<Ran> {
        let output = Command::new(program)
            .args(args)
            .output()
            .with_context(|| format!("cannot run {program}"))?;
        Ok(Ran {
            success: output.status.success(),
            stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        })
    }

    fn which(&self, program: &str) -> Option<PathBuf> {
        let path = std::env::var_os("PATH")?;
        let system = [
            "/usr/local/sbin",
            "/usr/local/bin",
            "/usr/sbin",
            "/usr/bin",
            "/sbin",
            "/bin",
        ];
        std::env::split_paths(&path)
            .chain(system.iter().map(PathBuf::from))
            .map(|dir| dir.join(program))
            .find(|candidate| candidate.is_file())
    }

    fn read(&self, path: &Path) -> Option<String> {
        std::fs::read_to_string(path).ok()
    }

    fn write(&self, path: &Path, contents: &str, mode: u32) -> anyhow::Result<()> {
        write_file(path, contents, mode).with_context(|| format!("cannot write {}", path.display()))
    }

    fn is_root(&self) -> bool {
        is_root()
    }

    fn has_systemd(&self) -> bool {
        Path::new("/run/systemd/system").is_dir()
    }
}

/// Writes `contents` to a temporary file beside `path` with `mode`, then
/// renames it into place, so `path` is never half written.
fn write_file(path: &Path, contents: &str, mode: u32) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let temporary = path.with_extension("partycast-new");
    let _ = std::fs::remove_file(&temporary);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(mode);
    }
    let mut file = options.open(&temporary)?;
    file.write_all(contents.as_bytes())?;
    file.sync_all()?;
    set_mode(&temporary, mode)?;
    std::fs::rename(&temporary, path)
}

/// Gives `path` exactly `mode`, which `open` reduced by the umask. Modes
/// are Unix's; elsewhere the file keeps its folder's access rules, as
/// `keys/` does.
#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn set_mode(_path: &Path, _mode: u32) -> std::io::Result<()> {
    Ok(())
}

/// Whether this process runs as root. Never on other platforms, which
/// have no root account.
#[cfg(unix)]
pub fn is_root() -> bool {
    rustix::process::geteuid().is_root()
}

/// Whether this process runs as root. Never on other platforms, which
/// have no root account.
#[cfg(not(unix))]
pub fn is_root() -> bool {
    false
}

// Modes, `sh` and root are Unix's.
#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    #[test]
    fn writes_with_the_mode_and_replaces() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("etc/partycast.toml");
        RealHost.write(&path, "a", 0o640).unwrap();
        RealHost.write(&path, "b", 0o640).unwrap();
        assert_eq!(RealHost.read(&path).as_deref(), Some("b"));
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o640);
    }

    #[test]
    fn runs_commands_and_finds_programs() {
        let ran = RealHost
            .run("sh", &["-c", "echo out; echo err >&2; exit 3"])
            .unwrap();
        assert_eq!(
            (ran.success, ran.stdout.as_str(), ran.stderr.as_str()),
            (false, "out\n", "err\n")
        );
        assert!(RealHost.which("sh").is_some());
        assert!(RealHost.which("partycast-no-such-program").is_none());
        assert!(RealHost.run("partycast-no-such-program", &[]).is_err());
    }
}

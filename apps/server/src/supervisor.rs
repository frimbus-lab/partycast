//! Keeps a child process running, restarting it with backoff when it exits.

use std::time::{Duration, Instant};

use tokio::process::Command;
use tokio::task::JoinHandle;

/// Restart delays: the first retry waits `min`, doubling up to `max`. A process
/// that ran for at least `stable` before exiting starts again from `min`.
#[derive(Debug, Clone, Copy)]
pub struct Backoff {
    pub min: Duration,
    pub max: Duration,
    pub stable: Duration,
}

impl Default for Backoff {
    fn default() -> Self {
        Self {
            min: Duration::from_secs(1),
            max: Duration::from_secs(30),
            stable: Duration::from_secs(60),
        }
    }
}

/// Starts `command()` now and again whenever it exits. Aborting the returned task
/// kills the child, so the process never outlives the server.
pub fn supervise<F>(name: &'static str, command: F, backoff: Backoff) -> JoinHandle<()>
where
    F: Fn() -> Command + Send + 'static,
{
    tokio::spawn(async move {
        let mut delay = backoff.min;
        loop {
            let started = Instant::now();
            run_once(name, command()).await;
            if started.elapsed() >= backoff.stable {
                delay = backoff.min;
            }
            tracing::info!(process = name, ?delay, "restarting");
            tokio::time::sleep(delay).await;
            delay = (delay * 2).min(backoff.max);
        }
    })
}

async fn run_once(name: &'static str, mut command: Command) {
    let mut child = match command.kill_on_drop(true).spawn() {
        Ok(child) => child,
        Err(error) => {
            tracing::error!(process = name, %error, "cannot start");
            return;
        }
    };
    tracing::info!(process = name, pid = child.id(), "started");
    match child.wait().await {
        Ok(status) => tracing::warn!(process = name, %status, "exited"),
        Err(error) => tracing::error!(process = name, %error, "lost track of the process"),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::path::Path;
    use std::time::Duration;

    use tokio::process::Command;

    use super::{Backoff, supervise};

    const FAST: Backoff = Backoff {
        min: Duration::from_millis(10),
        max: Duration::from_millis(20),
        stable: Duration::from_secs(3600),
    };

    fn shell(script: String) -> impl Fn() -> Command + Send + 'static {
        move || {
            let mut command = Command::new("sh");
            command.arg("-c").arg(&script);
            command
        }
    }

    async fn wait_for(mut done: impl FnMut() -> bool) {
        for _ in 0..200 {
            if done() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("condition not reached within 2 seconds");
    }

    fn read(path: &Path) -> String {
        std::fs::read_to_string(path).unwrap_or_default()
    }

    #[tokio::test]
    async fn restarts_a_process_that_exits() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runs");
        let task = supervise(
            "test",
            shell(format!("echo run >> {}", log.display())),
            FAST,
        );
        wait_for(|| read(&log).lines().count() >= 3).await;
        task.abort();
    }

    #[tokio::test]
    async fn aborting_kills_the_child() {
        let dir = tempfile::tempdir().unwrap();
        let pid_file = dir.path().join("pid");
        let script = format!("echo $$ > {}; exec sleep 30", pid_file.display());
        let task = supervise("test", shell(script), FAST);
        wait_for(|| read(&pid_file).ends_with('\n')).await;
        task.abort();
        let _ = task.await;
        let pid = read(&pid_file).trim().to_owned();
        let alive = || {
            std::process::Command::new("kill")
                .args(["-0", &pid])
                .status()
                .is_ok_and(|status| status.success())
        };
        wait_for(|| !alive()).await;
    }
}

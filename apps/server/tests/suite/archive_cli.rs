//! `partycast-server export`, `import` and `backup`, run as an operator runs
//! them, next to a server that has the data directory open.

use std::path::Path;
use std::process::Output;

use partycast_protocol::Role;

use crate::common;

use common::Server;
use common::archive::{PASSPHRASE, entries};

/// Runs the binary with `args` on `data_dir`, its stdin closed so it cannot
/// prompt, and `env` added.
async fn run(data_dir: &Path, args: &[&str], env: &[(&str, &str)]) -> Output {
    let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_partycast-server"));
    command
        .args(args)
        .env("PARTYCAST_DATA_DIR", data_dir)
        .env_remove("PARTYCAST_BACKUP_PASSPHRASE")
        .env_remove("PARTYCAST_BACKUP_PASSPHRASE_FILE")
        .stdin(std::process::Stdio::null());
    command.envs(env.iter().copied());
    let output = command.output().await.unwrap();
    for stream in [&output.stdout, &output.stderr] {
        let text = String::from_utf8_lossy(stream);
        assert!(
            !text.contains(PASSPHRASE),
            "the passphrase was printed: {text}"
        );
    }
    output
}

fn stdout(output: &Output) -> String {
    assert!(output.status.success(), "{output:?}");
    String::from_utf8(output.stdout.clone()).unwrap()
}

fn stderr(output: &Output) -> String {
    assert!(!output.status.success(), "{output:?}");
    String::from_utf8(output.stderr.clone()).unwrap()
}

const WITH_PASSPHRASE: [(&str, &str); 1] = [("PARTYCAST_BACKUP_PASSPHRASE", PASSPHRASE)];

#[tokio::test]
async fn export_next_to_a_running_server_then_import_elsewhere() {
    let server = Server::new();
    server.new_member().role(Role::Owner).create().await;
    let work = tempfile::tempdir().unwrap();
    let file = work.path().join("move.tar.zst.age");
    let file_arg = file.to_str().unwrap();
    let exported = run(server.dir.path(), &["export", file_arg], &WITH_PASSPHRASE).await;
    assert!(stdout(&exported).contains(server.state.fingerprint()));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&file).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600, "the archive is owner-only");
    }
    let secret = work.path().join("passphrase");
    std::fs::write(&secret, format!("{PASSPHRASE}\n")).unwrap();
    let from_file = [("PARTYCAST_BACKUP_PASSPHRASE_FILE", secret.to_str().unwrap())];
    let target = work.path().join("new-host");
    let imported = run(&target, &["import", file_arg], &from_file).await;
    assert!(stdout(&imported).contains(server.state.fingerprint()));
    let state = common::state(&target, None);
    assert_eq!(state.fingerprint(), server.state.fingerprint());
}

#[tokio::test]
async fn import_refuses_a_running_server_and_existing_data() {
    let server = Server::new();
    let work = tempfile::tempdir().unwrap();
    let file = work.path().join("a.tar.zst.age");
    let file_arg = file.to_str().unwrap();
    stdout(&run(server.dir.path(), &["export", file_arg], &WITH_PASSPHRASE).await);
    let replace = ["import", file_arg, "--replace"];
    let running = run(server.dir.path(), &replace, &WITH_PASSPHRASE).await;
    assert!(stderr(&running).contains("stop the server"));
    let existing = run(server.dir.path(), &["import", file_arg], &WITH_PASSPHRASE).await;
    assert!(stderr(&existing).contains("--replace"));
}

#[tokio::test]
async fn without_a_passphrase_or_terminal_the_commands_explain_what_to_set() {
    let server = Server::new();
    let file = server.dir.path().join("never.tar.zst.age");
    for args in [vec!["export", file.to_str().unwrap()], vec!["backup"]] {
        let output = run(server.dir.path(), &args, &[]).await;
        assert!(
            stderr(&output).contains("PARTYCAST_BACKUP_PASSPHRASE_FILE"),
            "{args:?}"
        );
    }
    assert!(!file.exists());
}

#[tokio::test]
async fn backup_writes_into_the_backup_directory_and_prunes() {
    let server = Server::new();
    let backups = tempfile::tempdir().unwrap();
    let mut env = vec![
        ("PARTYCAST_BACKUP__DIR", backups.path().to_str().unwrap()),
        ("PARTYCAST_BACKUP__KEEP", "1"),
    ];
    env.extend(WITH_PASSPHRASE);
    let old = backups
        .path()
        .join("partycast-20000101T000000Z.tar.zst.age");
    std::fs::write(&old, "").unwrap();
    let output = stdout(&run(server.dir.path(), &["backup"], &env).await);
    let names = entries(backups.path());
    assert_eq!(names.len(), 1, "{names:?}");
    assert!(output.contains(&names[0]), "{output}");
    assert!(!old.exists(), "the older backup was pruned");
}

/// Runs the binary with an archive on standard output or input, as
/// `docker exec … export - > file` and `docker run -i … import - < file` do.
async fn run_piped(
    data_dir: &Path,
    args: &[&str],
    stdio: std::process::Stdio,
    out: bool,
) -> Output {
    let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_partycast-server"));
    command
        .args(args)
        .env("PARTYCAST_DATA_DIR", data_dir)
        .envs(WITH_PASSPHRASE);
    // `output()` would capture standard output, so spawn with explicit streams.
    let piped = std::process::Stdio::piped;
    if out {
        command.stdout(stdio).stdin(std::process::Stdio::null());
    } else {
        command.stdin(stdio).stdout(piped());
    }
    let child = command.stderr(piped()).spawn().unwrap();
    child.wait_with_output().await.unwrap()
}

#[tokio::test]
async fn standard_output_and_input_carry_the_archive() {
    let server = Server::new();
    let work = tempfile::tempdir().unwrap();
    let file = work.path().join("piped.tar.zst.age");
    let output = std::fs::File::create(&file).unwrap();
    let exported = run_piped(server.dir.path(), &["export", "-"], output.into(), true).await;
    assert!(exported.status.success(), "{exported:?}");
    let summary = String::from_utf8(exported.stderr).unwrap();
    assert!(summary.contains(server.state.fingerprint()), "{summary}");
    let target = work.path().join("target");
    let input = std::fs::File::open(&file).unwrap();
    let imported = run_piped(&target, &["import", "-"], input.into(), false).await;
    assert!(stdout(&imported).contains("standard input"));
    assert_eq!(
        common::state(&target, None).fingerprint(),
        server.state.fingerprint()
    );
}

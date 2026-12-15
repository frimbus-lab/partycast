//! The server's version and available updates: `GET /server/version` for
//! admins, and the version on the command line.

use axum::http::{Method, StatusCode};
use partycast_protocol::Role;
use serde_json::{Value, json};

use crate::common;

use common::{Server, error, expected};

const VERSION: &str = env!("CARGO_PKG_VERSION");

#[tokio::test]
async fn admins_and_owners_see_the_version_and_others_may_not() {
    let server = Server::new();
    for role in [Role::Owner, Role::Admin] {
        let admin = server.new_member().role(role).create().await;
        let answer = server
            .act(&admin, Method::GET, "/server/version", Value::Null)
            .await;
        let unknown = json!({"current": VERSION, "updateCheck": false, "updateAvailable": false});
        assert_eq!(answer, (StatusCode::OK, unknown), "{role:?}");
    }
    for role in [Role::Moderator, Role::Member] {
        let member = server.new_member().role(role).create().await;
        let answer = server
            .act(&member, Method::GET, "/server/version", Value::Null)
            .await;
        assert_eq!(
            error(answer),
            expected(StatusCode::FORBIDDEN, "forbidden"),
            "{role:?}"
        );
    }
    let anonymous = server
        .call(Method::GET, "/server/version", None, Value::Null)
        .await;
    assert_eq!(
        error(anonymous),
        expected(StatusCode::UNAUTHORIZED, "unauthorized")
    );
}

#[tokio::test]
async fn a_newer_release_found_by_a_check_is_available() {
    let server = Server::new();
    let admin = server.new_member().role(Role::Admin).create().await;
    let newer = semver::Version::new(9999, 0, 0);
    assert!(server.state.updates().record(Some(newer), 1_800_000_000));
    let (status, answer) = server
        .act(&admin, Method::GET, "/server/version", Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        (
            &answer["latest"],
            &answer["updateAvailable"],
            &answer["checkedAt"]
        ),
        (&json!("9999.0.0"), &json!(true), &json!(1_800_000_000))
    );
}

fn run(args: &[&str], env: &[(&str, &str)]) -> std::process::Output {
    std::process::Command::new(env!("CARGO_BIN_EXE_partycast-server"))
        .args(args)
        .envs(env.iter().copied())
        .output()
        .unwrap()
}

#[test]
fn the_version_flag_prints_this_version() {
    let output = run(&["--version"], &[]);
    assert!(output.status.success());
    let text = String::from_utf8(output.stdout).unwrap();
    assert_eq!(text.trim(), format!("partycast-server {VERSION}"));
}

#[test]
fn self_update_refuses_to_run_in_a_container() {
    let output = run(&["self-update"], &[("container", "docker")]);
    assert!(!output.status.success());
    let text = String::from_utf8(output.stderr).unwrap();
    assert!(text.contains("pull the new image"), "{text}");
}

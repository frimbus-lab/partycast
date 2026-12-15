//! Nicknames are unique on a server (ADR 0021): joining and renaming are
//! refused when another member's nickname matches, ignoring letter case,
//! accents and compatibility forms. Members who already share one keep it.

use axum::http::{Method, StatusCode};
use partycast_protocol::Role;
use rusqlite::Connection;
use serde_json::{Value, json};

use crate::common;

use common::{Device, Server, error, expected, join};

#[tokio::test]
async fn joining_with_a_matching_nickname_is_refused_and_keeps_the_invitation() {
    let server = Server::new();
    server.new_member().nickname("José").create().await;
    let code = server.invite(Role::Member, Some(1), None).await;
    let device = Device::new(&server, 9);
    for taken in ["jose", " JOSÉ ", "ｊｏｓｅ"] {
        let response = device.sign_in(&server, join(&code, taken)).await;
        let refusal = expected(StatusCode::CONFLICT, "nickname_taken");
        assert_eq!(error(response), refusal, "{taken:?}");
    }
    // The refused joins spent nothing: the single-use code still works.
    let (status, session) = device.sign_in(&server, join(&code, "Josefa")).await;
    assert_eq!(status, StatusCode::OK, "{session}");
    assert_eq!(session["member"]["nickname"], "Josefa");
}

#[tokio::test]
async fn renaming_to_a_matching_nickname_is_refused() {
    let server = Server::new();
    server.new_member().nickname("Ana").create().await;
    let bruno = server.new_member().nickname("Bruno").create().await;
    let change = json!({ "nickname": "ANA" });
    let response = server.act(&bruno, Method::PATCH, "/me", change).await;
    assert_eq!(
        error(response),
        expected(StatusCode::CONFLICT, "nickname_taken")
    );
    let (_, me) = server.act(&bruno, Method::GET, "/me", Value::Null).await;
    assert_eq!(me["nickname"], "Bruno");
    // A member may change the case or accents of their own nickname.
    let own = json!({ "nickname": "BRUNÔ" });
    let (status, member) = server.act(&bruno, Method::PATCH, "/me", own).await;
    assert_eq!(
        (status, &member["nickname"]),
        (StatusCode::OK, &json!("BRUNÔ"))
    );
}

#[tokio::test]
async fn members_who_already_share_a_nickname_keep_it_until_one_renames() {
    let server = Server::new();
    let first = server
        .new_member()
        .nickname("granwithlasers")
        .create()
        .await;
    let second = server.new_member().nickname("gran").create().await;
    rename_behind_the_servers_back(&server, second.id, "granwithlasers");

    let same = json!({ "nickname": "granwithlasers" });
    let (status, _) = server.act(&second, Method::PATCH, "/me", same).await;
    assert_eq!(status, StatusCode::OK, "keeping the name is no change");
    let picture_only = json!({ "nickname": "GranWithLasers" });
    let response = server
        .act(&second, Method::PATCH, "/me", picture_only)
        .await;
    assert_eq!(
        error(response),
        expected(StatusCode::CONFLICT, "nickname_taken")
    );
    let renamed = json!({ "nickname": "granwithlasers 2" });
    let (status, _) = server.act(&second, Method::PATCH, "/me", renamed).await;
    assert_eq!(status, StatusCode::OK);
    // Now the first may change the case of theirs.
    let cased = json!({ "nickname": "GranWithLasers" });
    let (status, _) = server.act(&first, Method::PATCH, "/me", cased).await;
    assert_eq!(status, StatusCode::OK);
}

/// Gives member `id` a nickname without the API's checks, as a server before
/// ADR 0021 could have.
fn rename_behind_the_servers_back(server: &Server, id: u64, nickname: &str) {
    let connection = Connection::open(server.dir.path().join("partycast.db")).unwrap();
    let rename = "UPDATE members SET nickname = ?2 WHERE id = ?1";
    connection
        .execute(rename, rusqlite::params![id, nickname])
        .unwrap();
}

#[tokio::test]
async fn nobody_without_a_valid_invitation_learns_which_nicknames_are_taken() {
    let server = Server::new();
    server.new_member().nickname("Ana").create().await;
    let device = Device::new(&server, 9);
    let response = device.sign_in(&server, join("unknown", "Ana")).await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "invitation_invalid")
    );
}

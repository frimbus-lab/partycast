//! Kicking, banning and leaving (ADR 0021): who may remove whom, what a
//! removed member can still reach, and what every client hears.

use axum::http::{Method, StatusCode};
use partycast_protocol::{Role, close};
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;

mod common;

use common::realtime::{close_code, connect, listen, next_event};
use common::{Client, Device, Server, error, expected, join};

const ROLES: [Role; 4] = [Role::Owner, Role::Admin, Role::Moderator, Role::Member];

fn rank(role: Role) -> usize {
    ROLES.len() - ROLES.iter().position(|&r| r == role).unwrap()
}

async fn members(server: &Server, client: &Client) -> Vec<u64> {
    let (_, list) = server
        .act(client, Method::GET, "/members", Value::Null)
        .await;
    let list = list.as_array().unwrap().iter();
    list.map(|member| member["id"].as_u64().unwrap()).collect()
}

#[tokio::test]
async fn moderators_and_above_remove_only_members_ranked_below_them() {
    for actor_role in ROLES {
        for target_role in ROLES {
            let server = Server::new();
            let actor = server.new_member().role(actor_role).create().await;
            let target = server.new_member().role(target_role).create().await;
            let path = format!("/members/{}", target.id);
            let (status, body) = server.act(&actor, Method::DELETE, &path, Value::Null).await;
            let allowed =
                rank(actor_role) >= rank(Role::Moderator) && rank(actor_role) > rank(target_role);
            let wanted = if allowed {
                StatusCode::NO_CONTENT
            } else {
                StatusCode::FORBIDDEN
            };
            assert_eq!(status, wanted, "{actor_role:?} on {target_role:?}: {body}");
            let ban = json!({ "memberId": target.id });
            let (status, body) = server.act(&actor, Method::POST, "/bans", ban).await;
            let wanted = if allowed {
                StatusCode::NOT_FOUND
            } else {
                StatusCode::FORBIDDEN
            };
            assert_eq!(
                status, wanted,
                "ban {actor_role:?} on {target_role:?}: {body}"
            );
        }
    }
}

#[tokio::test]
async fn nobody_removes_themselves_through_moderation() {
    let server = Server::new();
    let owner = server.new_member().role(Role::Owner).create().await;
    let path = format!("/members/{}", owner.id);
    let response = server.act(&owner, Method::DELETE, &path, Value::Null).await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "forbidden")
    );
    let missing = server
        .act(&owner, Method::DELETE, "/members/999", Value::Null)
        .await;
    assert_eq!(error(missing), expected(StatusCode::NOT_FOUND, "not_found"));
}

#[tokio::test]
async fn a_kicked_member_is_cut_off_at_once_and_may_return_with_a_new_invitation() {
    let server = Server::new();
    let address = listen(&server).await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let device = Device::new(&server, 42);
    let member = server
        .new_member()
        .nickname("Kicked")
        .device(device)
        .create()
        .await;
    server.new_message(&member).create().await;
    let (mut watcher, _) = connect(address, &moderator, Value::Null).await;
    let (mut kicked, _) = connect(address, &member, Value::Null).await;

    let path = format!("/members/{}", member.id);
    let (status, _) = server
        .act(&moderator, Method::DELETE, &path, Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let removed = json!({ "type": "memberRemoved", "memberId": member.id });
    assert_eq!(without_seq(next_event(&mut watcher).await), removed);
    assert_eq!(without_seq(next_event(&mut kicked).await), removed);
    assert_eq!(
        close_code(&mut kicked).await,
        Some(CloseCode::from(close::KICKED))
    );
    let response = server.act(&member, Method::GET, "/me", Value::Null).await;
    assert_eq!(
        error(response),
        expected(StatusCode::UNAUTHORIZED, "unauthorized")
    );
    assert!(!members(&server, &moderator).await.contains(&member.id));
    let admin = server.new_member().role(Role::Admin).create().await;
    assert_audit(&server, &admin, ("memberKicked", member.id, "Kicked")).await;

    let code = server.invite(Role::Member, Some(1), None).await;
    let (status, session) = Device::new(&server, 42)
        .sign_in(&server, join(&code, "Back"))
        .await;
    assert_eq!(status, StatusCode::OK, "{session}");
    assert_ne!(session["member"]["id"], member.id, "a new membership");
}

#[tokio::test]
async fn a_banned_key_cannot_join_again_until_the_ban_is_lifted() {
    let server = Server::new();
    let address = listen(&server).await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let target = server.member(Role::Moderator, 7, "Banned").await;
    let (mut banned, _) = connect(address, &target, Value::Null).await;

    let (status, ban) = server
        .act(
            &admin,
            Method::POST,
            "/bans",
            json!({ "memberId": target.id }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{ban}");
    assert_eq!(
        (&ban["memberId"], &ban["nickname"]),
        (&json!(target.id), &json!("Banned"))
    );
    assert_eq!(
        (&ban["role"], &ban["bannedBy"]),
        (&json!("moderator"), &json!(admin.id))
    );
    assert_eq!(next_event(&mut banned).await["type"], "memberRemoved");
    assert_eq!(
        close_code(&mut banned).await,
        Some(CloseCode::from(close::BANNED))
    );
    assert_audit(&server, &admin, ("memberBanned", target.id, "Banned")).await;

    let code = server.invite(Role::Member, None, None).await;
    let device = Device::new(&server, 7);
    let refused = device.sign_in(&server, join(&code, "Again")).await;
    assert_eq!(error(refused), expected(StatusCode::FORBIDDEN, "banned"));
    let signing_in = device.sign_in(&server, Value::Null).await;
    assert_eq!(error(signing_in), expected(StatusCode::FORBIDDEN, "banned"));

    let (_, list) = server.act(&admin, Method::GET, "/bans", Value::Null).await;
    assert_eq!(list, json!([ban]));
    let path = format!("/bans/{}", ban["id"]);
    let (status, _) = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let lifted = ("memberUnbanned", ban["id"].as_u64().unwrap(), "Banned");
    assert_audit(&server, &admin, lifted).await;
    let (status, _) = device.sign_in(&server, join(&code, "Again")).await;
    assert_eq!(status, StatusCode::OK);
    let gone = server.act(&admin, Method::DELETE, &path, Value::Null).await;
    assert_eq!(error(gone), expected(StatusCode::NOT_FOUND, "not_found"));
}

#[tokio::test]
async fn bans_are_for_moderators_and_lifted_only_from_above_the_banned_role() {
    let server = Server::new();
    let owner = server.new_member().role(Role::Owner).create().await;
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let member = server.new_member().create().await;
    let admin = server.new_member().role(Role::Admin).create().await;
    let response = server.act(&member, Method::GET, "/bans", Value::Null).await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "forbidden")
    );
    let (_, ban) = server
        .act(
            &owner,
            Method::POST,
            "/bans",
            json!({ "memberId": admin.id }),
        )
        .await;
    let path = format!("/bans/{}", ban["id"]);
    let (status, _) = server
        .act(&moderator, Method::GET, "/bans", Value::Null)
        .await;
    assert_eq!(status, StatusCode::OK);
    let response = server
        .act(&moderator, Method::DELETE, &path, Value::Null)
        .await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "forbidden")
    );
    let (status, _) = server.act(&owner, Method::DELETE, &path, Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn a_member_leaves_but_the_last_owner_cannot() {
    let server = Server::new();
    let address = listen(&server).await;
    let owner = server.new_member().role(Role::Owner).create().await;
    let member = server.new_member().nickname("Leaver").create().await;
    let (mut other_device, _) = connect(address, &member, Value::Null).await;
    let (status, _) = server
        .act(&member, Method::DELETE, "/me", Value::Null)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(next_event(&mut other_device).await["type"], "memberRemoved");
    assert_eq!(
        close_code(&mut other_device).await,
        Some(CloseCode::from(close::LEFT))
    );
    assert_audit(&server, &owner, ("memberLeft", member.id, "Leaver")).await;

    let response = server.act(&owner, Method::DELETE, "/me", Value::Null).await;
    assert_eq!(
        error(response),
        expected(StatusCode::FORBIDDEN, "forbidden")
    );
    let second = server.new_member().role(Role::Owner).create().await;
    let (status, _) = server.act(&owner, Method::DELETE, "/me", Value::Null).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(members(&server, &second).await, [second.id]);
}

#[tokio::test]
async fn a_removed_members_messages_stay_without_an_author() {
    let server = Server::new();
    let moderator = server.new_member().role(Role::Moderator).create().await;
    let member = server.new_member().create().await;
    let message = server.new_message(&member).create().await;
    let path = format!("/members/{}", member.id);
    server
        .act(&moderator, Method::DELETE, &path, Value::Null)
        .await;
    let history = format!("/channels/{}/messages", message.channel_id);
    let (_, page) = server
        .act(&moderator, Method::GET, &history, Value::Null)
        .await;
    let kept = &page.as_array().unwrap()[0];
    assert_eq!(kept["id"], message.id);
    assert!(kept.get("authorId").is_none(), "{kept}");
}

fn without_seq(mut frame: Value) -> Value {
    frame.as_object_mut().unwrap().remove("seq");
    frame
}

/// `reader`, an admin or owner, finds `action` on `target` in the audit log.
async fn assert_audit(server: &Server, reader: &Client, entry: (&str, u64, &str)) {
    let (action, target, detail) = entry;
    let (_, log) = server
        .act(reader, Method::GET, "/audit-log", Value::Null)
        .await;
    let found = log.as_array().unwrap().iter().any(|entry| {
        entry["action"] == action && entry["targetId"] == target && entry["detail"] == detail
    });
    assert!(found, "no {action} for {target}: {log}");
}

//! The signed-in member's own profile: nickname and picture (ADR 0011).

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{AuditAction, Member, ServerFrame, UpdateProfile};
use rusqlite::Transaction;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::avatars::{discard, is_avatar};
use super::moderation::{Removal, remove};
use super::{ApiError, ApiJson, Authenticated, ErrorBody};
use crate::archive::layout::is_sha256_hex;
use crate::audit;
use crate::blobs::records;
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{BadRequest, NicknameTaken, NotFound, RateLimited};
use crate::text::normalize_name;
use crate::{members, nicknames};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(me, update_me, leave))
        .routes(routes!(remove_avatar))
}

/// The signed-in member.
#[utoipa::path(
    get, path = "/me",
    operation_id = "getMe", tag = "profile",
    security(("session" = [])),
    responses((status = 200, body = Member)),
)]
async fn me(session: Authenticated) -> Json<Member> {
    Json(session.member)
}

/// Leaves the server.
///
/// The member is deleted as if kicked: their sessions end, their realtime
/// connections close with `4007` and they leave voice; their messages stay,
/// without an author; their invitations stay usable. Joining again needs a new
/// invitation. The last owner cannot leave (`last_owner`).
#[utoipa::path(
    delete, path = "/me",
    operation_id = "leaveServer", tag = "profile",
    security(("session" = [])),
    responses(
        (status = 204, description = "The member left"),
        (status = 403, body = ErrorBody, description = "The member is the server's last owner \
            (`last_owner`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn leave(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let id = session.member.id;
    remove(&state, (id, id), Removal::Leave).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Changes the signed-in member's nickname or picture.
///
/// A nickname that matches another member's, ignoring letter case, accents
/// and compatibility forms, is `nickname_taken`. Only what is present and
/// different changes; a request that changes
/// nothing is answered without telling anyone. The picture is a digest from
/// `POST /avatars`: an unknown one is `not_found`, and `null` is refused (use
/// `DELETE /me/avatar`). Every member hears `memberUpdated`.
#[utoipa::path(
    patch, path = "/me",
    operation_id = "updateMe", tag = "profile",
    security(("session" = [])),
    request_body = UpdateProfile,
    responses(
        (status = 200, body = Member),
        (status = 400, response = BadRequest),
        (status = 404, response = NotFound),
        (status = 409, response = NicknameTaken),
        (status = 429, response = RateLimited),
    ),
)]
async fn update_me(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(update): ApiJson<UpdateProfile>,
) -> Result<Json<Member>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let nickname = update
        .nickname
        .map(|raw| normalize_name(&raw).ok_or_else(ApiError::invalid_nickname))
        .transpose()?;
    if update
        .avatar
        .as_deref()
        .is_some_and(|digest| !is_sha256_hex(digest))
    {
        return Err(ApiError::bad_request("avatar is not a picture digest"));
    }
    let change = Profile {
        nickname,
        avatar: update.avatar.map_or(AvatarChange::Keep, AvatarChange::Set),
    };
    apply(&state, session.member.id, change).await
}

/// Removes the signed-in member's picture, so they show initials.
#[utoipa::path(
    delete, path = "/me/avatar",
    operation_id = "removeMyAvatar", tag = "profile",
    security(("session" = [])),
    responses(
        (status = 200, body = Member),
        (status = 429, response = RateLimited),
    ),
)]
async fn remove_avatar(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Member>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let change = Profile {
        nickname: None,
        avatar: AvatarChange::Remove,
    };
    apply(&state, session.member.id, change).await
}

/// Applies `change` to member `id`, answering with the member as stored, and
/// removes the bytes of a picture that no member shows any more.
async fn apply(state: &AppState, id: u64, change: Profile) -> Result<Json<Member>, ApiError> {
    let changed = state
        .transact(
            move |transaction| change_profile(transaction, id, &change),
            |hub, changed| {
                if changed.differs {
                    let updated = changed.member.clone();
                    hub.broadcast(|seq| ServerFrame::MemberUpdated {
                        seq,
                        member: updated,
                    });
                }
                changed
            },
        )
        .await?;
    discard(state, changed.unused.into_iter().collect()).await;
    Ok(Json(changed.member))
}

/// A profile change: a `None` nickname stays as it is.
#[derive(Debug)]
struct Profile {
    nickname: Option<String>,
    avatar: AvatarChange,
}

#[derive(Debug)]
enum AvatarChange {
    Keep,
    Set(String),
    Remove,
}

/// What a change did: the member as stored, whether that differs from
/// before, which everyone is then told, and the picture it replaced if no
/// member shows it any more, whose bytes can go.
#[derive(Debug)]
struct Changed {
    member: Member,
    differs: bool,
    unused: Option<String>,
}

fn change_profile(
    transaction: &Transaction<'_>,
    id: u64,
    change: &Profile,
) -> Result<Changed, ApiError> {
    let before = members::get(transaction, id)?.ok_or_else(ApiError::unauthorized)?;
    let nickname = change
        .nickname
        .as_ref()
        .filter(|new| **new != before.nickname);
    let new_avatar = changes_avatar(&before, &change.avatar);
    if nickname.is_none() && !new_avatar {
        return Ok(Changed {
            member: before,
            differs: false,
            unused: None,
        });
    }
    if let Some(nickname) = nickname {
        rename(transaction, &before, nickname)?;
    }
    let unused = if new_avatar {
        set_avatar(transaction, &before, &change.avatar)?
    } else {
        None
    };
    let member = members::get(transaction, id)?.ok_or_else(ApiError::unauthorized)?;
    Ok(Changed {
        member,
        differs: true,
        unused,
    })
}

/// Whether `change` makes a difference to the picture `before` shows.
fn changes_avatar(before: &Member, change: &AvatarChange) -> bool {
    match change {
        AvatarChange::Keep => false,
        AvatarChange::Set(digest) => before.avatar.as_ref() != Some(digest),
        AvatarChange::Remove => before.avatar.is_some(),
    }
}

/// Renames the member, and records the nickname they had in the audit log.
/// A nickname another member's matches is refused (ADR 0021).
fn rename(transaction: &Transaction<'_>, before: &Member, nickname: &str) -> Result<(), ApiError> {
    if nicknames::is_taken(transaction, nickname, Some(before.id))? {
        return Err(ApiError::nickname_taken());
    }
    members::set_nickname(transaction, before.id, nickname)?;
    let change = audit::Change {
        actor: Some(before.id),
        action: AuditAction::MemberRenamed,
        target: Some(before.id),
        detail: Some(&before.nickname),
    };
    audit::record(transaction, change, unix_time())?;
    Ok(())
}

/// Sets or removes the picture; returns the one it replaced if no one shows it.
fn set_avatar(
    transaction: &Transaction<'_>,
    before: &Member,
    change: &AvatarChange,
) -> Result<Option<String>, ApiError> {
    let avatar = match change {
        AvatarChange::Set(digest) => Some(digest.as_str()),
        AvatarChange::Keep | AvatarChange::Remove => None,
    };
    if let Some(digest) = avatar
        && !is_avatar(transaction, digest)?
    {
        return Err(ApiError::missing("avatar"));
    }
    members::set_avatar(transaction, before.id, avatar)?;
    match &before.avatar {
        Some(old) if records::forget_unused_avatar(transaction, old)? => Ok(Some(old.clone())),
        _ => Ok(None),
    }
}

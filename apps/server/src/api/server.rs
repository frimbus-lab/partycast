//! The community's own profile: its icon (ADR 0023) and its welcome channel
//! (ADR 0024). The name stays the host's to configure.

use axum::Json;
use axum::extract::State;
use partycast_protocol::{
    AttachmentLimits, AuditAction, ChannelKind, ServerFrame, ServerProfile, UpdateServerProfile,
};
use rusqlite::Connection;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::avatars::{discard, is_avatar};
use super::{ApiError, ApiJson, Authenticated, current_role};
use crate::archive::layout::is_sha256_hex;
use crate::blobs::records;
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{BadRequest, Forbidden, NotFound, RateLimited};
use crate::permissions::{self, Permission};
use crate::{audit, channels, server_profile};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(get_server, update_server))
        .routes(routes!(remove_icon))
}

/// The server's profile: its icon and welcome channel.
#[utoipa::path(
    get, path = "/server",
    operation_id = "getServer", tag = "community",
    security(("session" = [])),
    responses((status = 200, body = ServerProfile)),
)]
async fn get_server(
    State(state): State<AppState>,
    _session: Authenticated,
) -> Result<Json<ServerProfile>, ApiError> {
    Ok(Json(current(&state).await?))
}

async fn current(state: &AppState) -> Result<ServerProfile, ApiError> {
    let limits = state.attachment_limits();
    state
        .read(move |connection| Ok(server_profile::get(connection, limits)?))
        .await
}

/// Changes the server's icon or welcome channel. Needs admin.
///
/// The icon is a digest from `POST /avatars`: an unknown one is `not_found`,
/// and `null` is refused (use `DELETE /server/icon`). The welcome channel is a
/// text channel, or `null` for none. Every member hears `serverUpdated`; new
/// members' connections then close with `4008` when the welcome channel
/// changed.
#[utoipa::path(
    patch, path = "/server",
    operation_id = "updateServer", tag = "community",
    security(("session" = [])),
    request_body = UpdateServerProfile,
    responses(
        (status = 200, body = ServerProfile),
        (status = 400, response = BadRequest),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn update_server(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(update): ApiJson<UpdateServerProfile>,
) -> Result<Json<ServerProfile>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    session.require(Permission::ManageServer)?;
    if update
        .icon
        .as_deref()
        .is_some_and(|icon| !is_sha256_hex(icon))
    {
        return Err(ApiError::bad_request("icon is not a digest"));
    }
    let change = Change {
        icon: update.icon.map_or(Icon::Keep, Icon::Set),
        welcome: update
            .welcome_channel_id
            .map_or(Welcome::Keep, Welcome::Set),
    };
    apply(&state, session.member.id, change).await
}

/// Removes the server's icon, so clients show its initials. Needs admin.
#[utoipa::path(
    delete, path = "/server/icon",
    operation_id = "removeServerIcon", tag = "community",
    security(("session" = [])),
    responses(
        (status = 200, body = ServerProfile),
        (status = 403, response = Forbidden),
        (status = 429, response = RateLimited),
    ),
)]
async fn remove_icon(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<ServerProfile>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    session.require(Permission::ManageServer)?;
    let change = Change {
        icon: Icon::Remove,
        welcome: Welcome::Keep,
    };
    apply(&state, session.member.id, change).await
}

#[derive(Debug)]
enum Icon {
    Keep,
    Set(String),
    Remove,
}

/// The welcome channel to keep, or to set: a channel, or none.
#[derive(Debug, Clone, Copy)]
enum Welcome {
    Keep,
    Set(Option<u64>),
}

#[derive(Debug)]
struct Change {
    icon: Icon,
    welcome: Welcome,
}

/// Applies `change`, announces what changed, and removes the bytes of an icon
/// nothing shows any more.
async fn apply(
    state: &AppState,
    actor_id: u64,
    change: Change,
) -> Result<Json<ServerProfile>, ApiError> {
    let (now, limits) = (unix_time(), state.attachment_limits());
    let (profile, unused) = state
        .transact(
            move |transaction| change_profile(transaction, (actor_id, &change, limits), now),
            |hub, (before, after, unused)| {
                let server = after.clone();
                if before.welcome_channel_id != after.welcome_channel_id {
                    hub.welcome_changed(|seq| ServerFrame::ServerUpdated { seq, server });
                } else if before != after {
                    hub.broadcast(|seq| ServerFrame::ServerUpdated { seq, server });
                }
                (after, unused)
            },
        )
        .await?;
    discard(state, unused.into_iter().collect()).await;
    Ok(Json(profile))
}

/// Applies `change`. Returns the profile as it was and as it is, to announce
/// what changed, and the replaced icon, if nothing shows it any more.
fn change_profile(
    connection: &Connection,
    (actor_id, change, limits): (u64, &Change, Option<AttachmentLimits>),
    now: i64,
) -> Result<(ServerProfile, ServerProfile, Option<String>), ApiError> {
    let role = current_role(connection, actor_id)?;
    if !permissions::allows(role, Permission::ManageServer) {
        return Err(ApiError::forbidden());
    }
    let before = server_profile::get(connection, limits)?;
    let unused = change_icon(connection, before.icon.as_deref(), &change.icon)?;
    change_welcome(connection, before.welcome_channel_id, change.welcome)?;
    let after = server_profile::get(connection, limits)?;
    record(connection, actor_id, (&before, &after), now)?;
    Ok((before, after, unused))
}

/// Sets or removes the icon, a stored avatar, if it changes. Returns the old
/// icon if it changed and nothing shows it any more.
fn change_icon(
    connection: &Connection,
    old: Option<&str>,
    icon: &Icon,
) -> Result<Option<String>, ApiError> {
    let new = match icon {
        Icon::Keep => return Ok(None),
        Icon::Set(digest) => Some(digest.as_str()),
        Icon::Remove => None,
    };
    if new == old {
        return Ok(None);
    }
    if let Some(digest) = new
        && !is_avatar(connection, digest)?
    {
        return Err(ApiError::missing("icon"));
    }
    server_profile::set_icon(connection, new)?;
    match old {
        Some(old) if records::forget_unused_avatar(connection, old)? => Ok(Some(old.to_owned())),
        _ => Ok(None),
    }
}

/// Makes `welcome` the welcome channel, a text channel, if it changes.
fn change_welcome(
    connection: &Connection,
    old: Option<u64>,
    welcome: Welcome,
) -> Result<(), ApiError> {
    let new = match welcome {
        Welcome::Set(new) if new != old => new,
        _ => return Ok(()),
    };
    if let Some(id) = new {
        let channel = channels::get(connection, id)?.ok_or(ApiError::missing("channel"))?;
        if channel.kind != ChannelKind::Text {
            return Err(ApiError::bad_request(
                "the welcome channel is a text channel",
            ));
        }
    }
    server_profile::set_welcome_channel(connection, new)?;
    Ok(())
}

/// Records each field that changed in the audit log, as `serverUpdated`.
fn record(
    connection: &Connection,
    actor_id: u64,
    (before, after): (&ServerProfile, &ServerProfile),
    now: i64,
) -> Result<(), ApiError> {
    let fields = [
        ("icon", before.icon != after.icon),
        (
            "welcomeChannel",
            before.welcome_channel_id != after.welcome_channel_id,
        ),
    ];
    for (field, _) in fields.into_iter().filter(|&(_, changed)| changed) {
        let change = audit::Change {
            actor: Some(actor_id),
            action: AuditAction::ServerUpdated,
            target: None,
            detail: Some(field),
        };
        audit::record(connection, change, now)?;
    }
    Ok(())
}

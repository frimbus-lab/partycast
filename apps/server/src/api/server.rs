//! The community's own profile: its icon (ADR 0022). The name stays the
//! host's to configure.

use axum::Json;
use axum::extract::State;
use partycast_protocol::{AuditAction, ServerFrame, ServerProfile, UpdateServerProfile};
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
use crate::{audit, server_profile};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(get_server, update_server))
        .routes(routes!(remove_icon))
}

/// The server's profile: its icon.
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
    let profile = state
        .db
        .call(|connection| Ok::<_, ApiError>(server_profile::get(connection)?))
        .await?;
    Ok(Json(profile))
}

/// Changes the server's icon. Needs admin.
///
/// The icon is a digest from `POST /avatars`: an unknown one is `not_found`,
/// and `null` is refused (use `DELETE /server/icon`). Every member hears
/// `serverUpdated`.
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
    match update.icon {
        Some(icon) if !is_sha256_hex(&icon) => Err(ApiError::bad_request("icon is not a digest")),
        Some(icon) => change_icon(&state, session.member.id, Some(icon)).await,
        None => Ok(Json(current(&state).await?)),
    }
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
    change_icon(&state, session.member.id, None).await
}

async fn current(state: &AppState) -> Result<ServerProfile, ApiError> {
    state
        .db
        .call(|connection| Ok::<_, ApiError>(server_profile::get(connection)?))
        .await
}

/// Sets or removes the icon, announcing a change, and removes the bytes of an
/// icon nothing shows any more.
async fn change_icon(
    state: &AppState,
    actor_id: u64,
    icon: Option<String>,
) -> Result<Json<ServerProfile>, ApiError> {
    let now = unix_time();
    let change = state
        .write(move |connection, hub| {
            let change = set_icon(connection, actor_id, icon.as_deref(), now)?;
            if change.changed {
                let server = change.profile.clone();
                hub.broadcast(|seq| ServerFrame::ServerUpdated { seq, server });
            }
            Ok(change)
        })
        .await?;
    discard(state, change.unused.into_iter().collect()).await;
    Ok(Json(change.profile))
}

/// What setting the icon did.
#[derive(Debug)]
struct IconChange {
    profile: ServerProfile,
    changed: bool,
    /// The replaced icon, if nothing shows it any more.
    unused: Option<String>,
}

/// Sets the icon in one transaction; an unchanged icon changes nothing.
fn set_icon(
    connection: &mut Connection,
    actor_id: u64,
    icon: Option<&str>,
    now: i64,
) -> Result<IconChange, ApiError> {
    let transaction = connection.transaction()?;
    let role = current_role(&transaction, actor_id)?;
    if !permissions::allows(role, Permission::ManageServer) {
        return Err(ApiError::forbidden());
    }
    let before = server_profile::get(&transaction)?;
    if before.icon.as_deref() == icon {
        let (changed, unused) = (false, None);
        return Ok(IconChange {
            profile: before,
            changed,
            unused,
        });
    }
    let unused = replace_icon(&transaction, before.icon.as_deref(), icon)?;
    let change = audit::Change {
        actor: Some(actor_id),
        action: AuditAction::ServerUpdated,
        target: None,
        detail: Some("icon"),
    };
    audit::record(&transaction, change, now)?;
    transaction.commit()?;
    let profile = server_profile::get(connection)?;
    Ok(IconChange {
        profile,
        changed: true,
        unused,
    })
}

/// Replaces icon `old` with `new`, a stored avatar. Returns `old` if nothing
/// shows it any more.
fn replace_icon(
    connection: &Connection,
    old: Option<&str>,
    new: Option<&str>,
) -> Result<Option<String>, ApiError> {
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

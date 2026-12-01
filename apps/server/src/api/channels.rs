//! Channels and read state.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{
    AttachmentLimits, AuditAction, Channel, ChannelKind, CreateChannel, MarkRead, ReadState,
    ServerFrame, UpdateChannel,
};
use rusqlite::Connection;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::visibility::{Sight, visible_channel};
use super::{ApiError, ApiJson, ApiPath, Authenticated, ErrorBody, Id};
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::media::MediaFeatures;
use crate::openapi::{Forbidden, InvalidChannelName, NotFound, RateLimited};
use crate::permissions::Permission;
use crate::realtime::Hub;
use crate::text;
use crate::{audit, channels, server_profile};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list, create))
        .routes(routes!(update, remove))
        .routes(routes!(mark_read))
        .routes(routes!(read_states))
}

/// Every channel the member sees, in display order: new members see only the
/// welcome channel.
#[utoipa::path(
    get, path = "/channels",
    operation_id = "listChannels", tag = "channels",
    security(("session" = [])),
    responses((status = 200, body = Vec<Channel>)),
)]
async fn list(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Vec<Channel>>, ApiError> {
    let member_id = session.member.id;
    let list = state
        .db
        .call(move |connection| {
            let sight = Sight::of(connection, member_id)?;
            let mut list = channels::list(connection)?;
            list.retain(|channel| sight.sees(channel.id));
            Ok::<_, ApiError>(list)
        })
        .await?;
    Ok(Json(list))
}

/// Creates a text or voice channel, placed last. Needs admin.
#[utoipa::path(
    post, path = "/channels",
    operation_id = "createChannel", tag = "channels",
    security(("session" = [])),
    request_body = CreateChannel,
    responses(
        (status = 201, body = Channel),
        (status = 400, response = InvalidChannelName),
        (status = 403, body = ErrorBody, description = "The member's role does not allow \
            this (`forbidden`), or a voice channel is asked for and the server offers no \
            voice (`feature_disabled`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn create(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(request): ApiJson<CreateChannel>,
) -> Result<(StatusCode, Json<Channel>), ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let actor = session.member.id;
    session.require(Permission::ManageChannels)?;
    let name = new_channel_name(&request, state.features)?;
    let now = unix_time();
    let channel = state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            let channel = channels::create(&transaction, &name, request.kind, now)?;
            record(
                &transaction,
                actor,
                AuditAction::ChannelCreated,
                &channel,
                now,
            )?;
            transaction.commit()?;
            let created = channel.clone();
            hub.broadcast(|seq| ServerFrame::ChannelCreated {
                seq,
                channel: created,
            });
            Ok(channel)
        })
        .await?;
    Ok((StatusCode::CREATED, Json(channel)))
}

/// Renames or moves a channel. Needs admin.
#[utoipa::path(
    patch, path = "/channels/{id}",
    operation_id = "updateChannel", tag = "channels",
    security(("session" = [])),
    params(Id),
    request_body = UpdateChannel,
    responses(
        (status = 200, body = Channel),
        (status = 400, response = InvalidChannelName),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn update(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
    ApiJson(request): ApiJson<UpdateChannel>,
) -> Result<Json<Channel>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let actor = session.member.id;
    let now = unix_time();
    session.require(Permission::ManageChannels)?;
    let request = checked_update(request)?;
    let channel = state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            let channel = channels::update(&transaction, id, &request)?;
            let channel = channel.ok_or_else(|| ApiError::missing("channel"))?;
            record(
                &transaction,
                actor,
                AuditAction::ChannelUpdated,
                &channel,
                now,
            )?;
            transaction.commit()?;
            let updated = channel.clone();
            hub.broadcast(|seq| ServerFrame::ChannelUpdated {
                seq,
                channel: updated,
            });
            Ok(channel)
        })
        .await?;
    Ok(Json(channel))
}

/// Deletes a channel and its messages. Needs admin. Everyone in a voice
/// channel is disconnected.
#[utoipa::path(
    delete, path = "/channels/{id}",
    operation_id = "deleteChannel", tag = "channels",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The channel was deleted"),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn remove(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let actor = session.member.id;
    let now = unix_time();
    session.require(Permission::ManageChannels)?;
    let (limits, store) = (state.attachment_limits(), state.blobs.clone());
    let kind = state
        .write(move |connection, hub| {
            let kind = delete(connection, hub, id, (actor, now, limits))?;
            // Its messages' files go with it (ADR 0025).
            crate::api::attachments::forget_orphans(connection, &*store)?;
            Ok(kind)
        })
        .await?;
    if let Some(voice) = state.voice.as_ref().filter(|_| kind == ChannelKind::Voice) {
        voice.close(id);
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Deletes a channel, empties its voice state and announces it. Returns the
/// channel's kind.
fn delete(
    connection: &mut Connection,
    hub: &Hub,
    id: u64,
    (actor, now, limits): (u64, i64, Option<AttachmentLimits>),
) -> Result<ChannelKind, ApiError> {
    let transaction = connection.transaction()?;
    let channel = channels::get(&transaction, id)?.ok_or(ApiError::missing("channel"))?;
    let welcome = server_profile::welcome_channel(&transaction)? == Some(id);
    channels::delete(&transaction, id)?;
    record(
        &transaction,
        actor,
        AuditAction::ChannelDeleted,
        &channel,
        now,
    )?;
    transaction.commit()?;
    hub.voice(|voice| voice.close(id, tokio::time::Instant::now()));
    hub.broadcast(|seq| ServerFrame::ChannelDeleted {
        seq,
        channel_id: id,
    });
    if welcome {
        // The welcome channel went with it (ADR 0024).
        let server = server_profile::get(connection, limits)?;
        hub.welcome_changed(|seq| ServerFrame::ServerUpdated { seq, server });
    }
    Ok(channel.kind)
}

/// The normalized name of a channel to create, if this server can create it.
fn new_channel_name(request: &CreateChannel, features: MediaFeatures) -> Result<String, ApiError> {
    match request.kind {
        ChannelKind::Unknown => return Err(ApiError::bad_request("unsupported channel kind")),
        ChannelKind::Voice if !features.voice => return Err(ApiError::feature_disabled("voice")),
        ChannelKind::Text | ChannelKind::Voice => {}
    }
    text::normalize_name(&request.name).ok_or_else(ApiError::invalid_channel_name)
}

/// Validates an update and normalizes its name.
fn checked_update(mut request: UpdateChannel) -> Result<UpdateChannel, ApiError> {
    if request
        .position
        .is_some_and(|position| position > channels::MAX_POSITION)
    {
        return Err(ApiError::bad_request("position must be at most 65535"));
    }
    if let Some(name) = &request.name {
        request.name = Some(text::normalize_name(name).ok_or_else(ApiError::invalid_channel_name)?);
    }
    Ok(request)
}

/// Records a channel change, naming the channel as it was or now is.
fn record(
    connection: &Connection,
    actor: u64,
    action: AuditAction,
    channel: &Channel,
    now: i64,
) -> rusqlite::Result<()> {
    let change = audit::Change {
        actor: Some(actor),
        action,
        target: Some(channel.id),
        detail: Some(&channel.name),
    };
    audit::record(connection, change, now)
}

/// Marks the channel read up to a message. Read state only moves forward.
#[utoipa::path(
    put, path = "/channels/{id}/read",
    operation_id = "markRead", tag = "channels",
    security(("session" = [])),
    params(Id),
    request_body = MarkRead,
    responses(
        (status = 204, description = "The read state was saved"),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn mark_read(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
    ApiJson(request): ApiJson<MarkRead>,
) -> Result<StatusCode, ApiError> {
    let member_id = session.member.id;
    state.limit(Limit::Read, Client::Member(member_id))?;
    // Ids are positive (chat.md), so 0 names no message.
    if request.message_id == 0 {
        return Err(ApiError::bad_request("messageId must be a message id"));
    }
    state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            visible_channel(&transaction, member_id, id)?;
            let before = channels::read_state(&transaction, member_id, id)?;
            channels::mark_read(&transaction, member_id, id, request.message_id)?;
            let read_state = channels::read_state(&transaction, member_id, id)?;
            transaction.commit()?;
            // Only progress is announced, so repeating a mark costs nothing.
            if let Some(read_state) = read_state.filter(|after| before.as_ref() != Some(after)) {
                // The member's other devices clear their unread badges.
                hub.notify(member_id, |seq| ServerFrame::ReadStateUpdated {
                    seq,
                    read_state,
                });
            }
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The member's read state, one entry per channel.
#[utoipa::path(
    get, path = "/read-states",
    operation_id = "listReadStates", tag = "channels",
    security(("session" = [])),
    responses((status = 200, body = Vec<ReadState>)),
)]
async fn read_states(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Vec<ReadState>>, ApiError> {
    let member_id = session.member.id;
    let list = state
        .db
        .call(move |connection| {
            let sight = Sight::of(connection, member_id)?;
            let mut list = channels::read_states(connection, member_id)?;
            list.retain(|read| sight.sees(read.channel_id));
            Ok::<_, ApiError>(list)
        })
        .await?;
    Ok(Json(list))
}

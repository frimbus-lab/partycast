//! Channels and read state.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, patch, put};
use axum::{Json, Router};
use partycast_protocol::{
    Channel, ChannelKind, CreateChannel, MarkRead, ReadState, ServerFrame, UpdateChannel,
};

use super::{ApiError, ApiJson, ApiPath, Authenticated};
use crate::channels;
use crate::db::unix_time;
use crate::http::AppState;
use crate::permissions::Permission;
use crate::text;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/channels", get(list).post(create))
        .route("/channels/{id}", patch(update).delete(remove))
        .route("/channels/{id}/read", put(mark_read))
        .route("/read-states", get(read_states))
}

async fn list(
    State(state): State<AppState>,
    _session: Authenticated,
) -> Result<Json<Vec<Channel>>, ApiError> {
    let list = state
        .db
        .call(|connection| Ok::<_, ApiError>(channels::list(connection)?))
        .await?;
    Ok(Json(list))
}

async fn create(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(request): ApiJson<CreateChannel>,
) -> Result<(StatusCode, Json<Channel>), ApiError> {
    session.require(Permission::ManageChannels)?;
    let name = text::normalize_name(&request.name).ok_or_else(ApiError::invalid_channel_name)?;
    if request.kind == ChannelKind::Unknown {
        return Err(ApiError::bad_request("unsupported channel kind"));
    }
    let now = unix_time();
    let channel = state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            let channel = channels::create(&transaction, &name, request.kind, now)?;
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

async fn update(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(id): ApiPath<u64>,
    ApiJson(mut request): ApiJson<UpdateChannel>,
) -> Result<Json<Channel>, ApiError> {
    session.require(Permission::ManageChannels)?;
    if request
        .position
        .is_some_and(|position| position > channels::MAX_POSITION)
    {
        return Err(ApiError::bad_request("position must be at most 65535"));
    }
    if let Some(name) = &request.name {
        request.name = Some(text::normalize_name(name).ok_or_else(ApiError::invalid_channel_name)?);
    }
    let channel = state
        .write(move |connection, hub| {
            let channel = channels::update(connection, id, &request)?;
            let channel = channel.ok_or_else(|| ApiError::missing("channel"))?;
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

async fn remove(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(id): ApiPath<u64>,
) -> Result<StatusCode, ApiError> {
    session.require(Permission::ManageChannels)?;
    state
        .write(move |connection, hub| {
            if !channels::delete(connection, id)? {
                return Err(ApiError::missing("channel"));
            }
            hub.broadcast(|seq| ServerFrame::ChannelDeleted {
                seq,
                channel_id: id,
            });
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn mark_read(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(id): ApiPath<u64>,
    ApiJson(request): ApiJson<MarkRead>,
) -> Result<StatusCode, ApiError> {
    let member_id = session.member.id;
    state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            channels::get(&transaction, id)?.ok_or(ApiError::missing("channel"))?;
            channels::mark_read(&transaction, member_id, id, request.message_id)?;
            let read_state = channels::read_state(&transaction, member_id, id)?;
            transaction.commit()?;
            if let Some(read_state) = read_state {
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

async fn read_states(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Vec<ReadState>>, ApiError> {
    let member_id = session.member.id;
    let list = state
        .db
        .call(move |connection| Ok::<_, ApiError>(channels::read_states(connection, member_id)?))
        .await?;
    Ok(Json(list))
}

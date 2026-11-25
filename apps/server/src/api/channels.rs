//! Channels and read state.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, patch, put};
use axum::{Json, Router};
use partycast_protocol::{Channel, ChannelKind, CreateChannel, MarkRead, ReadState, UpdateChannel};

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
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            let channel = channels::create(&transaction, &name, request.kind, now)?;
            transaction.commit()?;
            Ok::<_, ApiError>(channel)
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
    state
        .db
        .call(move |connection| Ok::<_, ApiError>(channels::update(connection, id, &request)?))
        .await?
        .map(Json)
        .ok_or_else(|| ApiError::missing("channel"))
}

async fn remove(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(id): ApiPath<u64>,
) -> Result<StatusCode, ApiError> {
    session.require(Permission::ManageChannels)?;
    let deleted = state
        .db
        .call(move |connection| Ok::<_, ApiError>(channels::delete(connection, id)?))
        .await?;
    if deleted {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::missing("channel"))
    }
}

async fn mark_read(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(id): ApiPath<u64>,
    ApiJson(request): ApiJson<MarkRead>,
) -> Result<StatusCode, ApiError> {
    let member_id = session.member.id;
    state
        .db
        .call(move |connection| {
            channels::get(connection, id)?.ok_or(ApiError::missing("channel"))?;
            channels::mark_read(connection, member_id, id, request.message_id)?;
            Ok::<_, ApiError>(())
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

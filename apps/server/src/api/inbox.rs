//! Sibling messages (chat.md §13, ADR 0032): a member's key posts a sealed
//! message for another of the member's keys, which lists and deletes the
//! messages waiting for it. The server never reads them.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{InboxMessage, PostInboxMessage, PostedInboxMessage};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, ApiJson, ApiPath, Authenticated, ErrorBody, Id};
use crate::db::unix_time;
use crate::http::AppState;
use crate::inbox::{self, Post, Refusal};
use crate::limits::{Client, Limit};
use crate::openapi::{NotFound, RateLimited};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(post, list))
        .routes(routes!(delete))
}

/// Posts a sealed message for another of the signed-in member's keys.
///
/// It is sent at once to the connections of that key as an `inbox` event,
/// and waits for it for 30 days, or until it deletes it.
#[utoipa::path(
    post, path = "/me/inbox",
    operation_id = "postInboxMessage", tag = "devices",
    security(("session" = [])),
    request_body = PostInboxMessage,
    responses(
        (status = 201, body = PostedInboxMessage),
        (status = 400, body = ErrorBody, description = "`sealed` is not base64url of 1 byte to \
            64 KiB, or the request is malformed (`bad_request`)"),
        (status = 404, body = ErrorBody, description = "`toKey` is not another current key of \
            the member (`not_found`)"),
        (status = 409, body = ErrorBody, description = "200 messages wait for that key \
            already (`inbox_full`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn post(
    State(state): State<AppState>,
    session: Authenticated,
    ApiJson(request): ApiJson<PostInboxMessage>,
) -> Result<(StatusCode, Json<PostedInboxMessage>), ApiError> {
    let member_id = session.member.id;
    state.limit(Limit::Inbox, Client::Member(member_id))?;
    let sealed = inbox::decode(&request.sealed)
        .ok_or_else(|| ApiError::bad_request("sealed is base64url of 1 byte to 64 KiB"))?;
    let (from_key, to_key) = (session.key.id, request.to_key);
    let id = state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            super::devices::still_signed_in(&transaction, member_id, from_key)?;
            let post = Post {
                member_id,
                from_key,
                to_key,
                sealed: &sealed,
            };
            let message = inbox::post(&transaction, post, unix_time())?.map_err(refused)?;
            transaction.commit()?;
            let id = message.id;
            hub.inbox((member_id, to_key), message);
            Ok(id)
        })
        .await?;
    Ok((StatusCode::CREATED, Json(PostedInboxMessage { id })))
}

fn refused(refusal: Refusal) -> ApiError {
    match refusal {
        Refusal::NoRecipient => ApiError::missing("device"),
        Refusal::Full => ApiError::inbox_full(),
    }
}

/// The messages waiting for this session's key, oldest first.
#[utoipa::path(
    get, path = "/me/inbox",
    operation_id = "listInbox", tag = "devices",
    security(("session" = [])),
    responses((status = 200, body = Vec<InboxMessage>)),
)]
async fn list(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<Vec<InboxMessage>>, ApiError> {
    let key_id = session.key.id;
    let messages = state
        .db
        .call(move |connection| Ok::<_, ApiError>(inbox::list(connection, key_id, unix_time())?))
        .await?;
    Ok(Json(messages))
}

/// Deletes a message waiting for this session's key, once the device has it.
#[utoipa::path(
    delete, path = "/me/inbox/{id}",
    operation_id = "deleteInboxMessage", tag = "devices",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The message was deleted"),
        (status = 404, response = NotFound),
    ),
)]
async fn delete(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<StatusCode, ApiError> {
    let key_id = session.key.id;
    let deleted = state
        .db
        .call(move |connection| Ok::<_, ApiError>(inbox::delete(connection, key_id, id)?))
        .await?;
    if !deleted {
        return Err(ApiError::missing("message"));
    }
    Ok(StatusCode::NO_CONTENT)
}

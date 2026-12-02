//! Adding and removing reactions to messages (chat.md §2).

use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::Message;
use serde::Deserialize;
use utoipa::IntoParams;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::messages::updated;
use super::visibility::visible_message;
use super::{ApiError, ApiPath, Authenticated, ErrorBody};
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::messages;
use crate::openapi::{NotFound, RateLimited};
use crate::text;

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(react, unreact))
}

/// The message and emoji of a reaction.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Path)]
struct ReactionPath {
    /// The message's id.
    #[param(minimum = 1)]
    id: u64,
    /// Percent-encoded; 1 to 16 characters without whitespace or control
    /// characters, that show as an emoji (chat.md §2): one has the
    /// `Emoji_Presentation` property, or U+FE0F follows one with the `Emoji`
    /// property. The pattern states only the first part.
    #[param(
        min_length = 1,
        max_length = 16,
        pattern = "^[^\\x00-\\x20\\x7f-\\xa0\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}]*$"
    )]
    emoji: String,
}

/// Adds the member's reaction. Adding one twice changes nothing.
#[utoipa::path(
    put, path = "/messages/{id}/reactions/{emoji}",
    operation_id = "addReaction", tag = "messages",
    security(("session" = [])),
    params(ReactionPath),
    responses(
        (status = 204, description = "The reaction is present"),
        (status = 404, response = NotFound),
        (status = 409, body = ErrorBody, description = "The message already has 20 distinct emoji \
            (`reaction_limit`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn react(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(ReactionPath { id, emoji }): ApiPath<ReactionPath>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Reaction, Client::Member(session.member.id))?;
    change_reaction(&state, session.member.id, id, emoji, true).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Removes the member's reaction.
#[utoipa::path(
    delete, path = "/messages/{id}/reactions/{emoji}",
    operation_id = "removeReaction", tag = "messages",
    security(("session" = [])),
    params(ReactionPath),
    responses(
        (status = 204, description = "The reaction is absent"),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn unreact(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(ReactionPath { id, emoji }): ApiPath<ReactionPath>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Reaction, Client::Member(session.member.id))?;
    change_reaction(&state, session.member.id, id, emoji, false).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Adds or removes a reaction and returns the message as it now is.
async fn change_reaction(
    state: &AppState,
    member_id: u64,
    id: u64,
    emoji: String,
    add: bool,
) -> Result<Message, ApiError> {
    if !text::is_valid_emoji(&emoji) {
        return Err(ApiError::bad_request("invalid emoji"));
    }
    let now = unix_time();
    state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            visible_message(&transaction, member_id, id)?;
            if add {
                if !messages::react(&transaction, id, &emoji, member_id, now)? {
                    return Err(ApiError::reaction_limit());
                }
            } else {
                messages::unreact(&transaction, id, &emoji, member_id)?;
            }
            let message = messages::get(&transaction, id)?.ok_or(ApiError::missing("message"))?;
            transaction.commit()?;
            updated(hub, &message);
            Ok(message)
        })
        .await
}

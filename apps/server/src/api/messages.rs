//! Message history, sending, editing, deleting and reactions.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{
    AuditAction, ChannelKind, EditMessage, Message, SendMessage, ServerFrame,
};
use rusqlite::Connection;
use serde::Deserialize;
use utoipa::IntoParams;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated, ErrorBody, Id, current_role};
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::messages::{self, Page};
use crate::openapi::{Forbidden, InvalidMessage, NotFound, RateLimited};
use crate::permissions::{self, Permission};
use crate::realtime::Hub;
use crate::{audit, channels, text};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(history, send))
        .routes(routes!(edit, remove))
        .routes(routes!(react, unreact))
}

/// One of `?before=<id>`, `?after=<id>` and `?around=<id>`, and `limit`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct HistoryQuery {
    /// The newest messages older than this id; the newest overall without it.
    before: Option<u64>,
    /// The oldest messages newer than this id.
    after: Option<u64>,
    /// This message of the channel and the messages around it: about half
    /// older and half newer. Not found unless the message is in the channel.
    around: Option<u64>,
    #[param(minimum = 1, maximum = 100, default = 50)]
    limit: Option<u32>,
}

impl HistoryQuery {
    /// The page asked for, and its size.
    fn page(&self) -> Result<(Page, u32), ApiError> {
        let page = match (self.before, self.after, self.around) {
            (before, None, None) => Page::Before(before),
            (None, Some(after), None) => Page::After(after),
            (None, None, Some(around)) => Page::Around(around),
            _ => {
                return Err(ApiError::bad_request(
                    "use only one of before, after and around",
                ));
            }
        };
        let limit = self.limit.unwrap_or(messages::DEFAULT_PAGE);
        if !(1..=messages::MAX_PAGE).contains(&limit) {
            return Err(ApiError::bad_request("limit must be between 1 and 100"));
        }
        Ok((page, limit))
    }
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

/// A page of history, oldest first.
#[utoipa::path(
    get, path = "/channels/{id}/messages",
    operation_id = "listMessages", tag = "messages",
    security(("session" = [])),
    params(Id, HistoryQuery),
    responses(
        (status = 200, body = Vec<Message>),
        (status = 404, body = ErrorBody, description = "The channel does not exist, or the \
            `around` message is not in it (`not_found`)"),
    ),
)]
async fn history(
    State(state): State<AppState>,
    _session: Authenticated,
    ApiPath(Id { id: channel_id }): ApiPath<Id>,
    ApiQuery(query): ApiQuery<HistoryQuery>,
) -> Result<Json<Vec<Message>>, ApiError> {
    let (page, limit) = query.page()?;
    let list = state
        .db
        .call(move |connection| {
            channels::get(connection, channel_id)?.ok_or(ApiError::missing("channel"))?;
            if let Page::Around(id) = page {
                let (target_channel, _) = locate(connection, id)?;
                if target_channel != channel_id {
                    return Err(ApiError::missing("message"));
                }
            }
            Ok::<_, ApiError>(messages::list(connection, channel_id, page, limit)?)
        })
        .await?;
    Ok(Json(list))
}

/// Sends a message, which also marks the channel read up to it.
#[utoipa::path(
    post, path = "/channels/{id}/messages",
    operation_id = "sendMessage", tag = "messages",
    security(("session" = [])),
    params(Id),
    request_body = SendMessage,
    responses(
        (status = 201, body = Message),
        (status = 400, body = ErrorBody, description = "The content breaks the message rules \
            (`invalid_message`), `replyTo` is not in this channel, the channel is not a \
            text channel, or the request is malformed (`bad_request`)"),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn send(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id: channel_id }): ApiPath<Id>,
    ApiJson(request): ApiJson<SendMessage>,
) -> Result<(StatusCode, Json<Message>), ApiError> {
    state.limit(Limit::Message, Client::Member(session.member.id))?;
    if !text::is_valid_message(&request.content) {
        return Err(ApiError::invalid_message());
    }
    let (author_id, now) = (session.member.id, unix_time());
    let message = state
        .write(move |connection, hub| store(connection, hub, channel_id, author_id, &request, now))
        .await?;
    Ok((StatusCode::CREATED, Json(message)))
}

/// Stores a new message and marks the channel read up to it for its author,
/// who has evidently read everything before it.
fn store(
    connection: &mut Connection,
    hub: &Hub,
    channel_id: u64,
    author_id: u64,
    request: &SendMessage,
    now: i64,
) -> Result<Message, ApiError> {
    let transaction = connection.transaction()?;
    let channel = channels::get(&transaction, channel_id)?.ok_or(ApiError::missing("channel"))?;
    if channel.kind != ChannelKind::Text {
        return Err(ApiError::bad_request("only text channels hold messages"));
    }
    check_reply(&transaction, channel_id, request.reply_to)?;
    let message = messages::create(&transaction, channel_id, author_id, request, now)?;
    channels::mark_read(&transaction, author_id, channel_id, message.id)?;
    let read_state = channels::read_state(&transaction, author_id, channel_id)?;
    transaction.commit()?;
    let created = message.clone();
    hub.broadcast(|seq| ServerFrame::MessageCreated {
        seq,
        message: created,
    });
    if let Some(read_state) = read_state {
        hub.notify(author_id, |seq| ServerFrame::ReadStateUpdated {
            seq,
            read_state,
        });
    }
    Ok(message)
}

/// Edits one's own message.
#[utoipa::path(
    patch, path = "/messages/{id}",
    operation_id = "editMessage", tag = "messages",
    security(("session" = [])),
    params(Id),
    request_body = EditMessage,
    responses(
        (status = 200, body = Message),
        (status = 400, response = InvalidMessage),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn edit(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
    ApiJson(request): ApiJson<EditMessage>,
) -> Result<Json<Message>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    if !text::is_valid_message(&request.content) {
        return Err(ApiError::invalid_message());
    }
    let (member_id, now) = (session.member.id, unix_time());
    let message = state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            let (_, author_id) = locate(&transaction, id)?;
            if author_id != Some(member_id) {
                return Err(ApiError::forbidden());
            }
            let message = messages::edit(&transaction, id, &request.content, now)?;
            transaction.commit()?;
            updated(hub, &message);
            Ok(message)
        })
        .await?;
    Ok(Json(message))
}

/// Deletes one's own message; moderators delete anyone's.
#[utoipa::path(
    delete, path = "/messages/{id}",
    operation_id = "deleteMessage", tag = "messages",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The message was deleted"),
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
    // Moderators are not limited here, so they can keep up with a spammer.
    if session.require(Permission::ManageMessages).is_err() {
        state.limit(Limit::Change, Client::Member(session.member.id))?;
    }
    let member_id = session.member.id;
    state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            let (channel_id, author_id) = locate(&transaction, id)?;
            let role = current_role(&transaction, member_id)?;
            let moderator = permissions::allows(role, Permission::ManageMessages);
            if author_id != Some(member_id) && !moderator {
                return Err(ApiError::forbidden());
            }
            messages::delete(&transaction, id)?;
            if author_id != Some(member_id) {
                record_moderation(&transaction, member_id, id, author_id)?;
            }
            transaction.commit()?;
            hub.broadcast(|seq| ServerFrame::MessageDeleted {
                seq,
                channel_id,
                message_id: id,
            });
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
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
            locate(&transaction, id)?;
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

/// Records a moderator deleting someone else's message.
fn record_moderation(
    connection: &Connection,
    moderator: u64,
    message_id: u64,
    author_id: Option<u64>,
) -> rusqlite::Result<()> {
    let author = author_id.map(|author| author.to_string());
    let change = audit::Change {
        actor: Some(moderator),
        action: AuditAction::MessageDeleted,
        target: Some(message_id),
        detail: author.as_deref(),
    };
    audit::record(connection, change, unix_time())
}

/// Tells every client about an edited message or changed reactions.
fn updated(hub: &Hub, message: &Message) {
    let message = message.clone();
    hub.broadcast(|seq| ServerFrame::MessageUpdated { seq, message });
}

/// A reply must point at a message in the same channel when it is sent.
fn check_reply(
    connection: &Connection,
    channel_id: u64,
    reply_to: Option<u64>,
) -> Result<(), ApiError> {
    let Some(id) = reply_to else {
        return Ok(());
    };
    match messages::locate(connection, id)? {
        Some((target_channel, _)) if target_channel == channel_id => Ok(()),
        _ => Err(ApiError::bad_request(
            "replyTo must be a message in this channel",
        )),
    }
}

/// The channel and author of a message that must exist.
fn locate(connection: &Connection, id: u64) -> Result<(u64, Option<u64>), ApiError> {
    messages::locate(connection, id)?.ok_or(ApiError::missing("message"))
}

//! Message history, sending, editing, deleting and reactions.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, patch, put};
use axum::{Json, Router};
use partycast_protocol::{AuditAction, EditMessage, Message, SendMessage, ServerFrame};
use rusqlite::Connection;
use serde::Deserialize;

use super::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated, current_role};
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::messages::{self, Page};
use crate::permissions::{self, Permission};
use crate::realtime::Hub;
use crate::{audit, channels, text};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/channels/{id}/messages", get(history).post(send))
        .route("/messages/{id}", patch(edit).delete(remove))
        .route(
            "/messages/{id}/reactions/{emoji}",
            put(react).delete(unreact),
        )
}

/// `?before=<id>` or `?after=<id>`, and `limit`.
#[derive(Debug, Deserialize)]
struct HistoryQuery {
    before: Option<u64>,
    after: Option<u64>,
    limit: Option<u32>,
}

async fn history(
    State(state): State<AppState>,
    _session: Authenticated,
    ApiPath(channel_id): ApiPath<u64>,
    ApiQuery(query): ApiQuery<HistoryQuery>,
) -> Result<Json<Vec<Message>>, ApiError> {
    let page = match (query.before, query.after) {
        (before, None) => Page::Before(before),
        (None, Some(after)) => Page::After(after),
        (Some(_), Some(_)) => return Err(ApiError::bad_request("use before or after, not both")),
    };
    let limit = query.limit.unwrap_or(messages::DEFAULT_PAGE);
    if !(1..=messages::MAX_PAGE).contains(&limit) {
        return Err(ApiError::bad_request("limit must be between 1 and 100"));
    }
    let list = state
        .db
        .call(move |connection| {
            channels::get(connection, channel_id)?.ok_or(ApiError::missing("channel"))?;
            Ok::<_, ApiError>(messages::list(connection, channel_id, page, limit)?)
        })
        .await?;
    Ok(Json(list))
}

async fn send(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(channel_id): ApiPath<u64>,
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
    channels::get(&transaction, channel_id)?.ok_or(ApiError::missing("channel"))?;
    check_reply(&transaction, channel_id, request.reply_to)?;
    let (content, reply_to) = (&request.content, request.reply_to);
    let message = messages::create(&transaction, channel_id, author_id, content, reply_to, now)?;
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

async fn edit(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(id): ApiPath<u64>,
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

async fn remove(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(id): ApiPath<u64>,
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

async fn react(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath((id, emoji)): ApiPath<(u64, String)>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Reaction, Client::Member(session.member.id))?;
    change_reaction(&state, session.member.id, id, emoji, true).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn unreact(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath((id, emoji)): ApiPath<(u64, String)>,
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

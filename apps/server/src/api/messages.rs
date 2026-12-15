//! Message history, sending, editing, deleting and reactions.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{
    AuditAction, ChannelKind, EditMessage, Message, ReadState, SendMessage, ServerFrame,
};
use rusqlite::Connection;
use serde::Deserialize;
use utoipa::IntoParams;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::attachments::forget;
use super::visibility::{visible_channel, visible_message};
use super::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated, ErrorBody, Id, current_role};
use crate::attachments::records;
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
    session: Authenticated,
    ApiPath(Id { id: channel_id }): ApiPath<Id>,
    ApiQuery(query): ApiQuery<HistoryQuery>,
) -> Result<Json<Vec<Message>>, ApiError> {
    let (page, limit) = query.page()?;
    let member_id = session.member.id;
    let list = state
        .read(move |connection| {
            visible_channel(connection, member_id, channel_id)?;
            if let Page::Around(id) = page {
                let (target_channel, _) = visible_message(connection, member_id, id)?;
                if target_channel != channel_id {
                    return Err(ApiError::missing("message"));
                }
            }
            Ok(messages::list(connection, channel_id, page, limit)?)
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
    let files = request.attachments.as_deref().unwrap_or_default();
    check_content(&request.content, !files.is_empty())?;
    if files.len() > state.attachments.max_files_per_message as usize {
        return Err(ApiError::invalid_attachment("too many attachments"));
    }
    let (author_id, now) = (session.member.id, unix_time());
    let message = state
        .transact(
            move |transaction| store(transaction, channel_id, author_id, &request, now),
            move |hub, (message, read_state)| {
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
                message
            },
        )
        .await?;
    Ok((StatusCode::CREATED, Json(message)))
}

/// Stores a new message and marks the channel read up to it for its author,
/// who has evidently read everything before it. Returns the message and the
/// author's read state, to announce.
fn store(
    connection: &Connection,
    channel_id: u64,
    author_id: u64,
    request: &SendMessage,
    now: i64,
) -> Result<(Message, Option<ReadState>), ApiError> {
    let channel = visible_channel(connection, author_id, channel_id)?;
    if channel.kind != ChannelKind::Text {
        return Err(ApiError::bad_request("only text channels hold messages"));
    }
    check_reply(connection, channel_id, request.reply_to)?;
    let message = messages::create(connection, channel_id, author_id, request, now)?;
    let message = bind_files(connection, message, author_id, request)?;
    channels::mark_read(connection, author_id, channel_id, message.id)?;
    let read_state = channels::read_state(connection, author_id, channel_id)?;
    Ok((message, read_state))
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
    if request.content.is_empty() {
        // Allowed only for a message with files, checked below.
    } else if !text::is_valid_message(&request.content) {
        return Err(ApiError::invalid_message());
    }
    let (member_id, now) = (session.member.id, unix_time());
    let message = state
        .transact(
            move |transaction| {
                let (_, author_id) = visible_message(transaction, member_id, id)?;
                if author_id != Some(member_id) {
                    return Err(ApiError::forbidden());
                }
                if request.content.is_empty() && records::count_of_message(transaction, id)? == 0 {
                    return Err(ApiError::invalid_message());
                }
                Ok(messages::edit(transaction, id, &request.content, now)?)
            },
            |hub, message| {
                updated(hub, &message);
                message
            },
        )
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
    let (member_id, store) = (session.member.id, state.blobs.clone());
    state
        .write(move |connection, hub| {
            let transaction = connection.transaction()?;
            let (channel_id, author_id) = visible_message(&transaction, member_id, id)?;
            let role = current_role(&transaction, member_id)?;
            let moderator = permissions::allows(role, Permission::ManageMessages);
            if author_id != Some(member_id) && !moderator {
                return Err(ApiError::forbidden());
            }
            let files = records::digests_of_message(&transaction, id)?;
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
            // Its files go with it (ADR 0025).
            forget(connection, &*store, &files)
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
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
pub(super) fn updated(hub: &Hub, message: &Message) {
    let message = message.clone();
    hub.broadcast(|seq| ServerFrame::MessageUpdated { seq, message });
}

/// Gives a new message the files the request lists, and returns it with them.
fn bind_files(
    connection: &Connection,
    message: Message,
    author_id: u64,
    request: &SendMessage,
) -> Result<Message, ApiError> {
    let Some(files) = request.attachments.as_deref().filter(|f| !f.is_empty()) else {
        return Ok(message);
    };
    if !records::bind(connection, message.id, message.channel_id, author_id, files)? {
        return Err(ApiError::invalid_attachment(
            "attachments must be your own pending uploads to this channel, each listed once",
        ));
    }
    messages::get(connection, message.id)?.ok_or(ApiError::missing("message"))
}

/// Content follows the message rules, or is empty for a message with files.
fn check_content(content: &str, with_files: bool) -> Result<(), ApiError> {
    if (content.is_empty() && with_files) || text::is_valid_message(content) {
        Ok(())
    } else {
        Err(ApiError::invalid_message())
    }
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

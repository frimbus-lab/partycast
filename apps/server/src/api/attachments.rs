//! Files sent with messages (ADR 0025, chat.md §10): uploading one to a
//! channel, serving it to members who see that channel, and removing it.

mod serve;
mod upload;

use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{AuditAction, Message, ServerFrame};
use rusqlite::Connection;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::visibility::Sight;
use super::{ApiError, ApiPath, Authenticated, Id, current_role};
use crate::attachments::records::{self, Located};
use crate::attachments::sweep;
use crate::blobs::BlobStore;
use crate::blobs::records as blob_records;
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{Forbidden, NotFound, RateLimited};
use crate::permissions::{self, Permission};
use crate::realtime::Hub;
use crate::{audit, messages};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(upload::upload))
        .routes(routes!(serve::download, remove))
}

/// The attachment `id`, if `member` may see it: its uploader while it is
/// pending, and afterwards whoever sees its channel. Otherwise `not_found`,
/// exactly as for an id that does not exist.
pub(crate) fn visible(connection: &Connection, member: u64, id: u64) -> Result<Located, ApiError> {
    let located = records::locate(connection, id)?;
    match located {
        Some(found) if found.message_id.is_none() && found.uploader == Some(member) => Ok(found),
        Some(found)
            if found.message_id.is_some()
                && Sight::of(connection, member)?.sees(found.channel_id) =>
        {
            Ok(found)
        }
        _ => Err(ApiError::missing("attachment")),
    }
}

/// Forgets `digests` that nothing references any more and removes their
/// bytes, holding the database so no upload of the same bytes races it.
pub(crate) fn forget(
    connection: &Connection,
    store: &dyn BlobStore,
    digests: &[String],
) -> Result<(), ApiError> {
    let forgotten = blob_records::forget_if_unreferenced(connection, digests)?;
    sweep::remove(store, &forgotten);
    Ok(())
}

/// Forgets every blob nothing references, as after deleting a channel.
pub(crate) fn forget_orphans(
    connection: &Connection,
    store: &dyn BlobStore,
) -> Result<(), ApiError> {
    let forgotten = blob_records::forget_unreferenced(connection)?;
    sweep::remove(store, &forgotten);
    Ok(())
}

/// Removes one file: one's own pending upload, a file from one's own
/// message, or, for moderators, a file from anyone's message.
///
/// A moderator removing someone else's file is recorded in the audit log as
/// `attachmentDeleted`. Removing the last file of a message without text
/// deletes the message; otherwise members hear `messageUpdated`.
#[utoipa::path(
    delete, path = "/attachments/{id}",
    operation_id = "deleteAttachment", tag = "messages",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The file was removed"),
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
    if session.require(Permission::ManageMessages).is_err() {
        state.limit(Limit::Change, Client::Member(session.member.id))?;
    }
    let (member, store) = (session.member.id, state.blobs.clone());
    state
        .write(move |connection, hub| {
            let digest = remove_one(connection, hub, member, id)?;
            forget(connection, &*store, &[digest])
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Removes the attachment in one transaction and announces it; returns its
/// digest, for the blob to be forgotten if nothing else uses it.
fn remove_one(
    connection: &mut Connection,
    hub: &Hub,
    member: u64,
    id: u64,
) -> Result<String, ApiError> {
    let transaction = connection.transaction()?;
    let found = visible(&transaction, member, id)?;
    let Some(message_id) = found.message_id else {
        records::delete(&transaction, id)?;
        transaction.commit()?;
        return Ok(found.digest);
    };
    let moderator = permissions::allows(
        current_role(&transaction, member)?,
        Permission::ManageMessages,
    );
    let own = found.author == Some(member);
    if !own && !moderator {
        return Err(ApiError::forbidden());
    }
    records::delete(&transaction, id)?;
    if !own {
        record_removal(&transaction, member, id, found.author)?;
    }
    let message = messages::get(&transaction, message_id)?.ok_or(ApiError::missing("message"))?;
    let emptied = message.attachments.is_empty() && message.content.is_empty();
    if emptied {
        messages::delete(&transaction, message_id)?;
    }
    transaction.commit()?;
    announce(hub, message, emptied);
    Ok(found.digest)
}

/// Tells members the message changed, or went with its last file.
fn announce(hub: &Hub, message: Message, emptied: bool) {
    if emptied {
        let (channel_id, message_id) = (message.channel_id, message.id);
        hub.broadcast(|seq| ServerFrame::MessageDeleted {
            seq,
            channel_id,
            message_id,
        });
    } else {
        hub.broadcast(|seq| ServerFrame::MessageUpdated { seq, message });
    }
}

fn record_removal(
    connection: &Connection,
    moderator: u64,
    id: u64,
    author: Option<u64>,
) -> rusqlite::Result<()> {
    let author = author.map(|author| author.to_string());
    let change = audit::Change {
        actor: Some(moderator),
        action: AuditAction::AttachmentDeleted,
        target: Some(id),
        detail: author.as_deref(),
    };
    audit::record(connection, change, unix_time())
}

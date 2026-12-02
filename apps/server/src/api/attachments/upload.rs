//! `POST /channels/{id}/attachments`: a file streamed to disk, typed from its
//! bytes, and kept pending until a message takes it (ADR 0025).

use axum::Json;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::http::header::CONTENT_LENGTH;
use partycast_protocol::{Attachment, ChannelKind};
use rusqlite::Connection;
use serde::Deserialize;
use utoipa::IntoParams;

use super::super::visibility::visible_channel;
use super::super::{ApiError, ApiPath, ApiQuery, Authenticated, Id};
use crate::attachments::receive::{self, Budget, Failure, Received, Refusal};
use crate::attachments::records::{self, NewAttachment};
use crate::attachments::{AttachmentsConfig, names};
use crate::blobs::BlobStore;
use crate::blobs::records::{self as blob_records, BlobKind, BlobRecord};
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{
    AttachmentBytes, Busy, FileTooLarge, NotFound, RateLimited, StorageFull, TooManyUploads,
};

/// Longest name read, in characters; the server keeps at most 128.
const MAX_NAME_INPUT: usize = 1024;

/// `?name=<file name>`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(super) struct UploadQuery {
    /// The file's name. The server keeps a sanitized form (chat.md §10).
    #[param(max_length = 1024)]
    name: String,
}

/// Uploads a file for a message in this channel.
///
/// The body is the file itself. Its `Content-Type` and name are not
/// trusted: the server finds the type from the bytes. The file stays
/// pending until a message lists it in `attachments`, for at most 24 hours.
#[utoipa::path(
    post, path = "/channels/{id}/attachments",
    operation_id = "uploadAttachment", tag = "messages",
    security(("session" = [])),
    params(Id, UploadQuery),
    request_body(content(
        (inline(AttachmentBytes) = "application/octet-stream"),
        (inline(AttachmentBytes) = "*/*"),
    ), description = "The file"),
    responses(
        (status = 201, body = Attachment),
        (status = 400, body = super::super::ErrorBody, description = "The file is empty, the \
            upload broke off, or the channel is not a text channel (`bad_request`)"),
        (status = 403, body = super::super::ErrorBody, description = "The host turned \
            uploads off (`feature_disabled`)"),
        (status = 404, response = NotFound),
        (status = 409, response = TooManyUploads),
        (status = 413, response = FileTooLarge),
        (status = 429, response = RateLimited),
        (status = 503, response = Busy),
        (status = 507, response = StorageFull),
    ),
)]
pub(super) async fn upload(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id: channel_id }): ApiPath<Id>,
    ApiQuery(UploadQuery { name }): ApiQuery<UploadQuery>,
    request: Request,
) -> Result<(StatusCode, Json<Attachment>), ApiError> {
    let config = state.attachments;
    if !config.uploads() {
        return Err(ApiError::feature_disabled("attachments"));
    }
    if name.chars().count() > MAX_NAME_INPUT {
        return Err(ApiError::bad_request(
            "the name is longer than 1024 characters",
        ));
    }
    let member = session.member.id;
    let declared = declared_length(&request);
    if declared.is_some_and(|length| length > config.max_file_bytes()) {
        return Err(ApiError::file_too_large(config.max_file_bytes()));
    }
    let room = check(&state, member, channel_id).await?;
    state.limit(Limit::Attachment, Client::Member(member))?;
    let _slot = state.uploads.reserve()?;
    let budget = Budget {
        max_file: config.max_file_bytes(),
        room,
    };
    let received = receive::receive(state.blobs.clone(), request.into_body(), budget)
        .await
        .map_err(|failure| refused(failure, config.max_file_bytes()))?;
    let name = names::sanitize(&name);
    let attachment = keep(&state, received, (member, channel_id, name)).await?;
    Ok((StatusCode::CREATED, Json(attachment)))
}

fn declared_length(request: &Request) -> Option<u64> {
    request
        .headers()
        .get(CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse().ok())
}

/// Checks the channel and the member's pending uploads before reading a
/// byte, and returns the room the quota leaves.
async fn check(state: &AppState, member: u64, channel_id: u64) -> Result<u64, ApiError> {
    let config = state.attachments;
    state
        .db
        .call(move |connection| {
            admissible(connection, member, channel_id, config.max_pending())?;
            let used = blob_records::attachment_usage(connection)?;
            Ok::<_, ApiError>(config.quota_bytes().saturating_sub(used))
        })
        .await
}

/// A text channel the member sees, and room for one more pending upload.
fn admissible(
    connection: &Connection,
    member: u64,
    channel_id: u64,
    max_pending: u32,
) -> Result<(), ApiError> {
    let channel = visible_channel(connection, member, channel_id)?;
    if channel.kind != ChannelKind::Text {
        return Err(ApiError::bad_request("only text channels hold messages"));
    }
    if records::pending_count(connection, member)? >= max_pending {
        return Err(ApiError::too_many_attachment_uploads());
    }
    Ok(())
}

fn refused(failure: Failure, max_file: u64) -> ApiError {
    match failure {
        Failure::Refused(Refusal::TooLarge) => ApiError::file_too_large(max_file),
        Failure::Refused(Refusal::StorageFull) => ApiError::storage_full(),
        Failure::Refused(Refusal::Empty) => ApiError::bad_request("the file is empty"),
        Failure::Refused(Refusal::BrokeOff) => ApiError::bad_request("the upload broke off"),
        Failure::Failed(error) => error.into(),
    }
}

/// Moves the file into the store and records it, in one database call, after
/// checking everything again: the channel, the pending uploads and the quota
/// may have changed while it streamed.
async fn keep(
    state: &AppState,
    received: Received,
    (member, channel_id, name): (u64, u64, String),
) -> Result<Attachment, ApiError> {
    let (config, store, now) = (state.attachments, state.blobs.clone(), unix_time());
    let staged = received.staged.clone();
    let kept = state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            admissible(&transaction, member, channel_id, config.max_pending())?;
            let digest = record_blob(&transaction, &*store, &received, (member, config, now))?;
            let new = NewAttachment {
                digest: &digest,
                name: &name,
                channel_id,
                uploader: member,
            };
            let attachment = records::insert(&transaction, &new, now)?;
            transaction.commit()?;
            Ok::<_, ApiError>(attachment)
        })
        .await;
    if kept.is_err() && staged.exists() {
        receive::discard(&staged);
    }
    kept
}

/// Moves the staged file into the store and records its blob, unless that
/// would pass the quota. Returns its digest.
fn record_blob(
    connection: &Connection,
    store: &dyn BlobStore,
    received: &Received,
    (member, config, now): (u64, AttachmentsConfig, i64),
) -> Result<String, ApiError> {
    let record = BlobRecord {
        digest: received.digest.clone(),
        kind: BlobKind::Attachment,
        media_type: received.media_type.to_owned(),
        size: received.size,
        dimensions: received.dimensions,
    };
    let known = blob_records::get(connection, &record.digest)?.is_some();
    let used = blob_records::attachment_usage(connection)?;
    if !known && used + received.size > config.quota_bytes() {
        return Err(ApiError::storage_full());
    }
    store
        .adopt(&received.staged, &record.digest)
        .map_err(anyhow::Error::from)?;
    blob_records::record(connection, &record, Some(member), now)?;
    Ok(record.digest)
}

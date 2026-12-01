//! `GET /attachments/{id}`: a file, streamed from disk, served so that a
//! hostile upload cannot run script anywhere (ADR 0025). Only PNG, JPEG, GIF
//! and WebP images whose header the server read are `inline`; everything else
//! is an `attachment` download. The type is always the one the server found,
//! sniffing is off, and a sandboxing Content Security Policy applies.

use std::io::{Read, Seek, SeekFrom};

use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::header::{
    ACCEPT_RANGES, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE,
    CONTENT_SECURITY_POLICY, CONTENT_TYPE, ETAG, IF_NONE_MATCH, RANGE, X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use partycast_protocol::Attachment;
use tokio::sync::mpsc;

use super::super::{ApiError, ApiPath, Authenticated, Id};
use super::visible;
use crate::attachments::records::Located;
use crate::attachments::sniff::{INLINE_IMAGES, TEXT};
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{AttachmentBytes, NotFound, RateLimited};

/// Bytes read from disk per chunk.
const CHUNK: usize = 64 * 1024;
/// Chunks read ahead of a slow client, at most.
const AHEAD: usize = 4;

/// The sandbox a browser applies if it ever renders the response itself.
const POLICY: &str = "default-src 'none'; sandbox; frame-ancestors 'none'";

/// A file sent with a message.
///
/// Members who see the message's channel may fetch it, and its uploader
/// while it is pending. `Range` requests for one range are answered with
/// `206`. Files never change, so the digest is the `ETag`.
#[utoipa::path(
    get, path = "/attachments/{id}",
    operation_id = "getAttachment", tag = "messages",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 200, body = inline(AttachmentBytes), content_type = "application/octet-stream",
            description = "The file, with the type the server found",
            headers(
                ("Content-Disposition" = String, description = "`inline` for PNG, JPEG, GIF \
                    and WebP images, `attachment` with the file name otherwise"),
                ("X-Content-Type-Options" = String, description = "`nosniff`"),
                ("Content-Security-Policy" = String, description = "A sandbox without sources"),
                ("ETag" = String, description = "The digest, quoted"),
            )),
        (status = 206, body = inline(AttachmentBytes), content_type = "application/octet-stream",
            description = "The requested range of the file"),
        (status = 304, description = "The client has it already"),
        (status = 404, response = NotFound),
        (status = 416, body = super::super::ErrorBody, description = "The range is outside \
            the file (`bad_request`)"),
        (status = 429, response = RateLimited),
    ),
)]
pub(super) async fn download(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let member = session.member.id;
    state.limit(Limit::Download, Client::Member(member))?;
    let found = state
        .db
        .call(move |connection| visible(connection, member, id))
        .await?;
    respond(&state, found, &headers).await
}

/// The file, part of it, or why not, with the safety headers.
async fn respond(
    state: &AppState,
    found: Located,
    headers: &HeaderMap,
) -> Result<Response, ApiError> {
    let etag =
        HeaderValue::try_from(format!("\"{}\"", found.digest)).map_err(anyhow::Error::from)?;
    let mut common = safety_headers(&found.attachment, etag.clone())?;
    if headers.get(IF_NONE_MATCH) == Some(&etag) {
        return Ok((StatusCode::NOT_MODIFIED, common).into_response());
    }
    let size = found.attachment.size;
    let (start, end, partial) = match requested_range(headers, size) {
        Ranged::Unsatisfiable => {
            let mut response = ApiError::range_not_satisfiable().into_response();
            let content_range = header(format!("bytes */{size}"))?;
            response.headers_mut().insert(CONTENT_RANGE, content_range);
            return Ok(response);
        }
        Ranged::Whole => (0, size.saturating_sub(1), false),
        Ranged::Part(start, end) => (start, end, true),
    };
    let body = stream(state, found.digest, start, end - start + 1).await?;
    common.insert(CONTENT_LENGTH, HeaderValue::from(end - start + 1));
    if !partial {
        return Ok((common, body).into_response());
    }
    common.insert(
        CONTENT_RANGE,
        header(format!("bytes {start}-{end}/{size}"))?,
    );
    Ok((StatusCode::PARTIAL_CONTENT, common, body).into_response())
}

fn header(value: String) -> Result<HeaderValue, ApiError> {
    Ok(HeaderValue::try_from(value).map_err(anyhow::Error::from)?)
}

/// The headers every answer about a file carries.
fn safety_headers(attachment: &Attachment, etag: HeaderValue) -> Result<HeaderMap, ApiError> {
    let mut headers = HeaderMap::new();
    let content_type = served_type(attachment);
    headers.insert(CONTENT_TYPE, header(content_type)?);
    headers.insert(CONTENT_DISPOSITION, header(disposition(attachment))?);
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(POLICY));
    headers.insert(ETAG, etag);
    headers.insert(
        CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    headers.insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    Ok(headers)
}

/// Whether the file is an image shown inline: one of the four types, with
/// dimensions the server read.
pub(crate) fn is_inline(attachment: &Attachment) -> bool {
    INLINE_IMAGES.contains(&attachment.media_type.as_str()) && attachment.width.is_some()
}

/// The type sent: the one the server found, which is never markup; an image
/// it could not size is sent as bytes.
fn served_type(attachment: &Attachment) -> String {
    match attachment.media_type.as_str() {
        TEXT => "text/plain; charset=utf-8".to_owned(),
        image if INLINE_IMAGES.contains(&image) && !is_inline(attachment) => {
            "application/octet-stream".to_owned()
        }
        other => other.to_owned(),
    }
}

/// `inline` for previewable images, else `attachment` with the name, as
/// RFC 6266 asks: an ASCII fallback and the UTF-8 name percent-encoded.
pub(crate) fn disposition(attachment: &Attachment) -> String {
    if is_inline(attachment) {
        return "inline".to_owned();
    }
    let ascii: String = attachment
        .name
        .chars()
        .map(|c| {
            if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let encoded: String = attachment
        .name
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"!#$&+-.^_`|~".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{encoded}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Ranged {
    Whole,
    /// First and last byte, inclusive.
    Part(u64, u64),
    Unsatisfiable,
}

/// The one range `Range` asks for in a file of `size` bytes. Anything but a
/// single `bytes=` range is ignored, and the whole file is sent.
pub(crate) fn requested_range(headers: &HeaderMap, size: u64) -> Ranged {
    let Some(spec) = headers
        .get(RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().strip_prefix("bytes="))
        .filter(|spec| !spec.contains(','))
    else {
        return Ranged::Whole;
    };
    let Some((first, last)) = spec.trim().split_once('-') else {
        return Ranged::Whole;
    };
    let number = |text: &str| text.trim().parse::<u64>().ok();
    let range = match (first.trim().is_empty(), number(first), number(last)) {
        (true, None, Some(suffix)) if suffix > 0 => Some((size.saturating_sub(suffix), size - 1)),
        (false, Some(start), None) if last.trim().is_empty() => {
            Some((start, size.saturating_sub(1)))
        }
        (false, Some(start), Some(end)) if start <= end => {
            Some((start, end.min(size.saturating_sub(1))))
        }
        _ => return Ranged::Whole,
    };
    match range {
        Some((start, end)) if size > 0 && start < size => Ranged::Part(start, end),
        _ => Ranged::Unsatisfiable,
    }
}

/// `length` bytes of the blob from `start`, read on the blocking pool a chunk
/// at a time and sent as the client takes them, never held whole.
async fn stream(
    state: &AppState,
    digest: String,
    start: u64,
    length: u64,
) -> Result<Body, ApiError> {
    let store = state.blobs.clone();
    let file = tokio::task::spawn_blocking(move || store.open(&digest))
        .await
        .map_err(anyhow::Error::from)?
        .map_err(anyhow::Error::from)?
        .ok_or(ApiError::missing("attachment"))?;
    let (sender, receiver) = mpsc::channel::<std::io::Result<Bytes>>(AHEAD);
    tokio::task::spawn_blocking(move || read_into(file, start, length, &sender));
    let chunks = futures_util::stream::unfold(receiver, |mut receiver| async move {
        receiver.recv().await.map(|chunk| (chunk, receiver))
    });
    Ok(Body::from_stream(chunks))
}

/// Reads the range into `sender` until it is done or the client goes away.
fn read_into(
    mut file: std::fs::File,
    start: u64,
    length: u64,
    sender: &mpsc::Sender<std::io::Result<Bytes>>,
) {
    if let Err(error) = file.seek(SeekFrom::Start(start)) {
        let _ = sender.blocking_send(Err(error));
        return;
    }
    let mut reader = file.take(length);
    loop {
        let mut chunk = vec![0; CHUNK];
        match reader.read(&mut chunk) {
            Ok(0) => return,
            Ok(read) => {
                chunk.truncate(read);
                if sender.blocking_send(Ok(Bytes::from(chunk))).is_err() {
                    return;
                }
            }
            Err(error) => {
                let _ = sender.blocking_send(Err(error));
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests;

//! Members' pictures (ADR 0010, ADR 0011): uploading one, which the server
//! decodes and re-encodes, and serving them to members from the blob store.

use axum::Json;
use axum::body::{Body, Bytes};
use axum::extract::{Request, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, ETAG, IF_NONE_MATCH};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use partycast_protocol::UploadedAvatar;
use rusqlite::Connection;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, ApiPath, Authenticated};
use crate::archive::layout::is_sha256_hex;
use crate::avatars::{self, Refusal};
use crate::blobs::records::{self, BlobKind, BlobRecord};
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{Busy, ImageBytes, InvalidImage, NotFound, RateLimited, TooManyUploads};

/// Pictures a member may have uploaded without showing them. Showing a
/// picture, or replacing it, frees its place.
pub const MAX_UNUSED_UPLOADS: u32 = 5;

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(upload_avatar))
        .routes(routes!(get_avatar))
}

/// Uploads a picture for `PATCH /me`.
///
/// The body is the image itself, sent as `image/*`: PNG, JPEG or WebP, at most
/// 5 MiB and 2048 × 2048 pixels; its format is read from its bytes. The server
/// turns it upright, crops it to a square, scales it to at most 512 pixels and
/// stores a new PNG without the upload's metadata.
#[utoipa::path(
    post, path = "/avatars",
    operation_id = "uploadAvatar", tag = "profile",
    security(("session" = [])),
    request_body(
        content(
            (inline(ImageBytes) = "image/png"),
            (inline(ImageBytes) = "image/jpeg"),
            (inline(ImageBytes) = "image/webp"),
        ),
        description = "PNG, JPEG or WebP",
    ),
    responses(
        (status = 201, body = UploadedAvatar),
        (status = 400, response = InvalidImage),
        (status = 409, response = TooManyUploads),
        (status = 413, response = InvalidImage),
        (status = 415, response = InvalidImage),
        (status = 429, response = RateLimited),
        (status = 503, response = Busy),
    ),
)]
async fn upload_avatar(
    State(state): State<AppState>,
    session: Authenticated,
    request: Request,
) -> Result<(StatusCode, Json<UploadedAvatar>), ApiError> {
    let uploader = session.member.id;
    // Checked before the body is read; a request refused here does not spend
    // the member's upload allowance.
    let slot = state.decodes.reserve()?;
    if !is_image_type(request.headers()) {
        return Err(ApiError::invalid_image(Refusal::Unsupported));
    }
    check_unused(&state, uploader).await?;
    state.limit(Limit::Upload, Client::Member(uploader))?;
    let bytes = read_upload(request.into_body()).await?;
    let avatar = slot
        .run(move || avatars::process(&bytes))
        .await?
        .map_err(ApiError::invalid_image)?;
    let size = avatar.size;
    let digest = store_avatar(&state, avatar, uploader).await?;
    let response = UploadedAvatar {
        avatar: digest,
        size,
    };
    Ok((StatusCode::CREATED, Json(response)))
}

/// Whether the request says it sends an image; its bytes decide which.
fn is_image_type(headers: &HeaderMap) -> bool {
    headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .trim_start()
                .to_ascii_lowercase()
                .starts_with("image/")
        })
}

/// Refuses an upload while the member has too many pictures they do not show.
async fn check_unused(state: &AppState, member: u64) -> Result<(), ApiError> {
    let unused = state
        .db
        .call(move |connection| Ok::<_, ApiError>(records::unused_uploads(connection, member)?))
        .await?;
    if unused >= MAX_UNUSED_UPLOADS {
        return Err(ApiError::too_many_uploads());
    }
    Ok(())
}

/// The body, up to [`avatars::MAX_UPLOAD_BYTES`]. Anything longer is too
/// large; a body that breaks off is a bad request.
async fn read_upload(body: Body) -> Result<Bytes, ApiError> {
    axum::body::to_bytes(body, avatars::MAX_UPLOAD_BYTES)
        .await
        .map_err(|error| {
            let error = error.into_inner();
            if error.is::<http_body_util::LengthLimitError>() {
                ApiError::invalid_image(Refusal::TooLarge)
            } else {
                ApiError::bad_request("the upload broke off")
            }
        })
}

/// Stores the picture as a blob and records it in one database call, so the
/// sweep never sees its bytes without a record (ADR 0025), and returns its
/// digest.
async fn store_avatar(
    state: &AppState,
    avatar: avatars::Avatar,
    uploader: u64,
) -> Result<String, ApiError> {
    let store = state.blobs.clone();
    let now = unix_time();
    state
        .db
        .call(move |connection| {
            let digest = store.put(&avatar.png).map_err(anyhow::Error::from)?;
            let record = BlobRecord {
                digest: digest.clone(),
                kind: BlobKind::Avatar,
                media_type: avatars::MEDIA_TYPE.to_owned(),
                size: avatar.png.len() as u64,
                dimensions: Some((avatar.size, avatar.size)),
            };
            records::record(connection, &record, Some(uploader), now)?;
            Ok::<_, ApiError>(digest)
        })
        .await
}

/// Whether `digest`, a well-formed digest, names a stored avatar. Blobs of
/// other kinds are never pictures.
pub(super) fn is_avatar(connection: &Connection, digest: &str) -> Result<bool, ApiError> {
    Ok(records::get(connection, digest)?.is_some_and(|blob| blob.kind == BlobKind::Avatar))
}

/// Removes the bytes of pictures whose records a committed change deleted
/// (ADR 0013). A failure only leaves a file behind, so it is logged.
pub(super) async fn discard(state: &AppState, digests: Vec<String>) {
    if digests.is_empty() {
        return;
    }
    let store = state.blobs.clone();
    let removed = tokio::task::spawn_blocking(move || {
        digests.iter().try_for_each(|digest| store.remove(digest))
    })
    .await;
    if let Err(error) = removed.map_err(anyhow::Error::from).and_then(|r| Ok(r?)) {
        tracing::warn!(%error, "could not remove a picture no one shows");
    }
}

/// `{digest}` in a path.
#[derive(Debug, serde::Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Path)]
struct Digest {
    /// SHA-256 of the picture, in lower-case hex.
    #[param(pattern = "^[0-9a-f]{64}$")]
    digest: String,
}

/// A member's picture, as a PNG.
///
/// Pictures never change, so the digest is the `ETag` and responses may be
/// cached for good. Pictures are small (a 512-pixel PNG), so they are read
/// whole rather than streamed (ADR 0010).
#[utoipa::path(
    get, path = "/avatars/{digest}",
    operation_id = "getAvatar", tag = "profile",
    security(("session" = [])),
    params(Digest),
    responses(
        (status = 200, content_type = "image/png", body = inline(ImageBytes), description = "The picture",
            headers(
                ("ETag" = String, description = "The digest, quoted"),
                ("Cache-Control" = String, description = "`private, max-age=31536000, immutable`"),
            )),
        (status = 304, description = "The client has it already",
            headers(
                ("ETag" = String, description = "The digest, quoted"),
                ("Cache-Control" = String, description = "`private, max-age=31536000, immutable`"),
            )),
        (status = 404, response = NotFound),
    ),
)]
async fn get_avatar(
    State(state): State<AppState>,
    _session: Authenticated,
    ApiPath(Digest { digest }): ApiPath<Digest>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    if !is_sha256_hex(&digest) {
        return Err(ApiError::missing("avatar"));
    }
    let etag = HeaderValue::try_from(format!("\"{digest}\"")).map_err(anyhow::Error::from)?;
    // Checked first, so a 304 never confirms a digest that is not a picture.
    known_avatar(&state, digest.clone()).await?;
    if headers.get(IF_NONE_MATCH) == Some(&etag) {
        return Ok((StatusCode::NOT_MODIFIED, cache_headers(etag)).into_response());
    }
    let bytes = read_avatar(&state, digest).await?;
    let mut response = (cache_headers(etag), bytes).into_response();
    let headers = response.headers_mut();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static(avatars::MEDIA_TYPE));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    Ok(response)
}

/// Fails with `not_found` unless `digest` names a stored picture.
async fn known_avatar(state: &AppState, digest: String) -> Result<(), ApiError> {
    let known = state
        .db
        .call(move |connection| is_avatar(connection, &digest))
        .await?;
    if known {
        Ok(())
    } else {
        Err(ApiError::missing("avatar"))
    }
}

/// The bytes of a known picture.
async fn read_avatar(state: &AppState, digest: String) -> Result<Vec<u8>, ApiError> {
    let store = state.blobs.clone();
    tokio::task::spawn_blocking(move || store.get(&digest))
        .await
        .map_err(anyhow::Error::from)?
        .map_err(anyhow::Error::from)?
        .ok_or(ApiError::missing("avatar"))
}

/// Immutable: a digest always names the same bytes. Private: only members see it.
fn cache_headers(etag: HeaderValue) -> [(axum::http::HeaderName, HeaderValue); 2] {
    [
        (ETAG, etag),
        (
            CACHE_CONTROL,
            HeaderValue::from_static("private, max-age=31536000, immutable"),
        ),
    ]
}

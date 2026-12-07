//! The OpenAPI document for the HTTP protocol. It is built from the handlers'
//! annotations, which also register the protocol routes, so the two cannot
//! drift.
//! `docs/spec/openapi.json` is this document; `mise run openapi:check` fails
//! when the committed copy is stale.

use std::collections::BTreeMap;

use partycast_protocol::API_V1;
use utoipa::openapi::path::Operation;
use utoipa::openapi::schema::{AnyOfBuilder, ObjectBuilder, Type};
use utoipa::openapi::security::{Http, HttpAuthScheme, SecurityScheme};
use utoipa::openapi::{OpenApi, Ref, RefOr, Schema};
use utoipa::{OpenApi as _, ToResponse};
use utoipa_axum::router::OpenApiRouter;

mod requests;

use crate::api::ErrorBody;
use crate::http::{self, AppState};

#[derive(utoipa::OpenApi)]
#[openapi(
    info(
        title = "PartyCast protocol",
        version = "1",
        description = "HTTP endpoints of protocol v1. The realtime frames, sign-in \
                       signatures and invitation links are specified in `docs/spec`. \
                       Within v1, enums and objects only grow: clients ignore unknown \
                       fields and accept unknown enum values.",
        license(name = "Apache-2.0", identifier = "Apache-2.0"),
    ),
    tags(
        (name = "discovery", description = "What a client reads before signing in"),
        (name = "invitations", description = "The page an invitation link opens in a browser"),
        (name = "auth", description = "Sign-in, joining and sessions"),
        (name = "community", description = "Members, invitations and the audit log"),
        (name = "profile", description = "The signed-in member's nickname and picture"),
        (name = "devices", description = "A member's devices: the keys they sign in with"),
        (name = "channels", description = "Channels and read state"),
        (name = "messages", description = "Messages and reactions"),
        (name = "voice", description = "Joining voice channels, and watch links"),
        (name = "realtime", description = "The event stream"),
    ),
    components(responses(
        BadRequest,
        Unauthorized,
        Forbidden,
        NotFound,
        RateLimited,
        Internal,
        InvalidChannelName,
        InvalidMessage,
        FeatureDisabled,
        InvalidImage,
        Busy,
        TooManyUploads,
        NicknameTaken,
        FileTooLarge,
        StorageFull,
    )),
)]
struct Document;

/// The request is malformed (`bad_request`); `message` says how.
#[derive(Debug, ToResponse)]
pub struct BadRequest(pub ErrorBody);

/// The session token is missing, unknown or expired (`unauthorized`).
#[derive(Debug, ToResponse)]
pub struct Unauthorized(pub ErrorBody);

/// An unexpected server error (`internal`); details are in the server log.
#[derive(Debug, ToResponse)]
pub struct Internal(pub ErrorBody);

/// Too many requests (`rate_limited`); retry after `Retry-After` seconds.
#[derive(Debug, ToResponse)]
#[response(headers(("Retry-After" = u64, description = "Seconds to wait before retrying")))]
pub struct RateLimited(pub ErrorBody);

/// The member, channel, message or invitation does not exist (`not_found`).
#[derive(Debug, ToResponse)]
pub struct NotFound(pub ErrorBody);

/// The member's role does not allow this (`forbidden`).
#[derive(Debug, ToResponse)]
pub struct Forbidden(pub ErrorBody);

/// The name breaks the nickname rules (`invalid_channel_name`), or the request
/// is malformed (`bad_request`).
#[derive(Debug, ToResponse)]
pub struct InvalidChannelName(pub ErrorBody);

/// The content breaks the message rules (`invalid_message`), or the request is
/// malformed (`bad_request`).
#[derive(Debug, ToResponse)]
pub struct InvalidMessage(pub ErrorBody);

/// The host turned off the media feature this needs (`feature_disabled`).
#[derive(Debug, ToResponse)]
pub struct FeatureDisabled(pub ErrorBody);

/// The upload is not a usable picture (`invalid_image`): too large (413), not
/// sent as an image or not PNG, JPEG or WebP (415), or unreadable (400).
#[derive(Debug, ToResponse)]
pub struct InvalidImage(pub ErrorBody);

/// The server is decoding as many pictures as it can (`busy`); retry after
/// `Retry-After` seconds.
#[derive(Debug, ToResponse)]
#[response(headers(("Retry-After" = u64, description = "Seconds to wait before retrying")))]
pub struct Busy(pub ErrorBody);

/// The member has uploaded too many pictures they do not show
/// (`too_many_uploads`); show one before uploading more.
#[derive(Debug, ToResponse)]
pub struct TooManyUploads(pub ErrorBody);

/// Another member's nickname matches this one, ignoring letter case,
/// accents and compatibility forms (`nickname_taken`).
#[derive(Debug, ToResponse)]
pub struct NicknameTaken(pub ErrorBody);

/// The file is larger than the host allows (`file_too_large`).
#[derive(Debug, ToResponse)]
pub struct FileTooLarge(pub ErrorBody);

/// Attachments filled the storage the host set aside (`storage_full`); ask
/// the host.
#[derive(Debug, ToResponse)]
pub struct StorageFull(pub ErrorBody);

/// A file's bytes, as a request or response body.
#[derive(Debug, utoipa::ToSchema)]
#[schema(value_type = String, format = Binary)]
pub struct AttachmentBytes(pub Vec<u8>);

/// An image's bytes, as a request or response body.
#[derive(Debug, utoipa::ToSchema)]
#[schema(value_type = String, format = Binary)]
pub struct ImageBytes(pub Vec<u8>);

/// The OpenAPI document for every protocol endpoint.
pub fn document() -> OpenApi {
    let (_, mut document) = OpenApiRouter::<AppState>::with_openapi(Document::openapi())
        .merge(http::discovery_routes())
        .merge(crate::landing::routes())
        .nest(API_V1, crate::api::routes())
        .split_for_parts();
    apply_conventions(&mut document);
    document
}

/// Adds what holds for every endpoint and is therefore not repeated on each
/// one: the session scheme, the shared error responses, and closed enums.
fn apply_conventions(document: &mut OpenApi) {
    let components = document.components.get_or_insert_default();
    let bearer = Http::builder()
        .scheme(HttpAuthScheme::Bearer)
        .description(Some("A session token from `POST /api/v1/auth/session`"))
        .build();
    components.add_security_scheme("session", SecurityScheme::Http(bearer));
    let mut closed = BTreeMap::new();
    for (name, schema) in &mut components.schemas {
        if let RefOr::T(schema) = schema
            && let Some(known) = open_enum(name, schema)
        {
            closed.insert(name.clone(), known);
        }
    }
    requests::close_enums(document, &closed);
    for item in document.paths.paths.values_mut() {
        let operations = [
            &mut item.get,
            &mut item.put,
            &mut item.post,
            &mut item.delete,
            &mut item.patch,
        ];
        for operation in operations.into_iter().flatten() {
            add_shared_responses(operation);
            describe_statuses(operation);
        }
    }
}

/// Enums in which `unknown` is a value servers send, not only how clients
/// read a value from a newer server.
const UNKNOWN_IS_A_VALUE: [&str; 1] = ["EnrolledVia"];

/// Every enum has an `unknown` variant that parses values from newer servers.
/// Within v1 enums only grow (`discovery.md`, compatibility rules), so the
/// document lists the known values and also accepts any other string, which
/// clients must tolerate. Returns the closed list of known values.
fn open_enum(name: &str, schema: &mut Schema) -> Option<Schema> {
    let Schema::Object(known) = schema else {
        return None;
    };
    let values = known.enum_values.as_mut()?;
    if !UNKNOWN_IS_A_VALUE.contains(&name) {
        values.retain(|value| value != "unknown");
    }
    let closed = Schema::Object(known.clone());
    let description = known.description.take();
    let known = Schema::Object(known.clone());
    let other = ObjectBuilder::new()
        .schema_type(Type::String)
        .description(Some("A value added by a newer server"));
    *schema = AnyOfBuilder::new()
        .item(known.clone())
        .item(other)
        .description(description)
        .build()
        .into();
    Some(closed)
}

fn add_shared_responses(operation: &mut Operation) {
    if is_page(operation) {
        return;
    }
    let needs_session = !operation.security.as_deref().unwrap_or_default().is_empty();
    let has_input = operation.request_body.is_some()
        || !operation
            .parameters
            .as_deref()
            .unwrap_or_default()
            .is_empty();
    let responses = &mut operation.responses.responses;
    let shared = |name: &str| RefOr::Ref(Ref::from_response_name(name));
    if has_input {
        responses
            .entry("400".to_owned())
            .or_insert_with(|| shared("BadRequest"));
    }
    if needs_session {
        responses
            .entry("401".to_owned())
            .or_insert_with(|| shared("Unauthorized"));
    }
    // Only operations that read input or the database can fail unexpectedly.
    if has_input || needs_session {
        responses
            .entry("500".to_owned())
            .or_insert_with(|| shared("Internal"));
    }
}

/// Whether `operation` serves an HTML page. Pages answer a malformed path
/// with an HTML `404` and read no database, so they have no `400` or `500`.
fn is_page(operation: &Operation) -> bool {
    operation
        .responses
        .responses
        .get("200")
        .is_some_and(|response| match response {
            RefOr::T(response) => response.content.contains_key("text/html"),
            RefOr::Ref(_) => false,
        })
}

/// OpenAPI requires a description on every response; a success response
/// says enough with its status and body.
fn describe_statuses(operation: &mut Operation) {
    for (code, response) in &mut operation.responses.responses {
        if let RefOr::T(response) = response
            && response.description.is_empty()
        {
            let reason = code.parse().ok().and_then(|code| {
                axum::http::StatusCode::from_u16(code)
                    .ok()?
                    .canonical_reason()
            });
            reason
                .unwrap_or_default()
                .clone_into(&mut response.description);
        }
    }
}

#[cfg(test)]
mod tests;

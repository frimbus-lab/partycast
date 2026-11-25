//! The OpenAPI document for the HTTP protocol. It is built from the handlers'
//! annotations, which also register the protocol routes, so the two cannot
//! drift.
//! `docs/spec/openapi.json` is this document; `mise run openapi:check` fails
//! when the committed copy is stale.

use partycast_protocol::API_V1;
use utoipa::openapi::path::Operation;
use utoipa::openapi::schema::{AnyOfBuilder, ObjectBuilder, Type};
use utoipa::openapi::security::{Http, HttpAuthScheme, SecurityScheme};
use utoipa::openapi::{OpenApi, Ref, RefOr, Schema};
use utoipa::{OpenApi as _, ToResponse};
use utoipa_axum::router::OpenApiRouter;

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
        (name = "auth", description = "Sign-in, joining and sessions"),
        (name = "community", description = "Members, invitations and the audit log"),
        (name = "channels", description = "Text channels and read state"),
        (name = "messages", description = "Messages and reactions"),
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

/// The OpenAPI document for every protocol endpoint.
pub fn document() -> OpenApi {
    let (_, mut document) = OpenApiRouter::<AppState>::with_openapi(Document::openapi())
        .merge(http::discovery_routes())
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
    for schema in components.schemas.values_mut() {
        if let RefOr::T(schema) = schema {
            open_enum(schema);
        }
    }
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

/// Every enum has an `unknown` variant that parses values from newer servers.
/// Within v1 enums only grow (`discovery.md`, compatibility rules), so the
/// document lists the known values and also accepts any other string, which
/// clients must tolerate.
fn open_enum(schema: &mut Schema) {
    let Schema::Object(known) = schema else {
        return;
    };
    let Some(values) = &mut known.enum_values else {
        return;
    };
    values.retain(|value| value != "unknown");
    let description = known.description.take();
    let other = ObjectBuilder::new()
        .schema_type(Type::String)
        .description(Some("A value added by a newer server"));
    *schema = AnyOfBuilder::new()
        .item(known.clone())
        .item(other)
        .description(description)
        .build()
        .into();
}

fn add_shared_responses(operation: &mut Operation) {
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
mod tests {
    use std::collections::HashSet;

    use utoipa::openapi::RefOr;

    use super::document;

    #[test]
    fn operation_ids_are_unique_and_errors_are_api_errors() {
        let document = document();
        let mut ids = HashSet::new();
        for (path, item) in &document.paths.paths {
            let operations = [&item.get, &item.put, &item.post, &item.delete, &item.patch];
            for operation in operations.into_iter().flatten() {
                let id = operation.operation_id.clone().unwrap_or_default();
                assert!(ids.insert(id), "duplicate operation id on {path}");
                for (code, response) in &operation.responses.responses {
                    let json = match response {
                        RefOr::Ref(_) => true,
                        RefOr::T(response) => response.content.contains_key("application/json"),
                    };
                    // The upgrade rejections come from axum as plain text.
                    let plain = path.ends_with("/realtime") && code != "429";
                    assert!(code.as_str() < "400" || json || plain, "{path} {code}");
                }
            }
        }
    }
}

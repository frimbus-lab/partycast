//! The server's version and available updates (`docs/spec/chat.md` §7).

use axum::Json;
use axum::extract::State;
use partycast_protocol::ServerVersion;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, Authenticated};
use crate::http::AppState;
use crate::openapi::Forbidden;
use crate::permissions::Permission;

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(server_version))
}

/// The version this server runs and the newest stable release its update
/// checks found. Needs admin.
#[utoipa::path(
    get, path = "/server/version",
    operation_id = "getServerVersion", tag = "community",
    security(("session" = [])),
    responses(
        (status = 200, body = ServerVersion),
        (status = 403, response = Forbidden),
    ),
)]
async fn server_version(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<ServerVersion>, ApiError> {
    session.require(Permission::ViewUpdates)?;
    Ok(Json(state.updates.status()))
}

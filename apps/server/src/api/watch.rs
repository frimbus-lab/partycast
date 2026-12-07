//! Watch links (`docs/spec/voice.md` §8): a member sharing a screen invites
//! browser guests to watch it, and guests ask to watch without a session.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use partycast_protocol::{CreateWatchToken, WatchLink, WatchToken};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, ApiJson, ApiPath, Authenticated, ClientIp, ErrorBody, Id};
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{FeatureDisabled, NotFound, RateLimited};
use crate::watch;

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(create_watch_link))
        .routes(routes!(end_watch_link))
        .routes(routes!(create_watch_token))
}

/// Creates the member's watch link, ending their earlier one, for the screen
/// share they show in a voice channel now. The code is shown only here.
#[utoipa::path(
    post, path = "/watch-links",
    operation_id = "createWatchLink", tag = "voice",
    security(("session" = [])),
    responses(
        (status = 200, body = WatchLink),
        (status = 403, body = ErrorBody, description = "The server does not offer watch \
            links (`feature_disabled`), or the member's role may not share a screen \
            (`forbidden`)"),
        (status = 409, body = ErrorBody, description = "The member shows no screen share \
            in a voice channel (`not_sharing`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn create_watch_link(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<Json<WatchLink>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let link = watch::create(&state, &session.member, session.key.id).await?;
    Ok(Json(link))
}

/// Ends the member's own watch link, which disconnects every guest.
#[utoipa::path(
    delete, path = "/watch-links/{id}",
    operation_id = "endWatchLink", tag = "voice",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The link ended"),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn end_watch_link(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<StatusCode, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    watch::end_own(&state, session.member.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A guest's token to watch the screen share of a live watch link. No
/// session: the code is the credential. Unknown, malformed and ended codes
/// get the same `404`.
#[utoipa::path(
    post, path = "/watch-tokens",
    operation_id = "createWatchToken", tag = "voice",
    request_body = CreateWatchToken,
    responses(
        (status = 200, body = WatchToken),
        (status = 400, body = ErrorBody, description = "The name breaks the rules, or the \
            request is malformed (`bad_request`)"),
        (status = 403, response = FeatureDisabled),
        (status = 404, response = NotFound),
        (status = 409, body = ErrorBody, description = "The link is live, but as many guests \
            watch as the server allows (`watch_full`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn create_watch_token(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    ApiJson(request): ApiJson<CreateWatchToken>,
) -> Result<Json<WatchToken>, ApiError> {
    state.limit(Limit::Watch, Client::address(ip))?;
    let token = watch::guest_token(&state, request).await?;
    Ok(Json(token))
}

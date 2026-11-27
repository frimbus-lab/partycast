//! Joining voice channels (`docs/spec/voice.md` §2).

use axum::Json;
use axum::extract::State;
use partycast_protocol::{ChannelKind, VoiceToken};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::{ApiError, ApiPath, Authenticated, ErrorBody, Id};
use crate::channels;
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{FeatureDisabled, NotFound, RateLimited};

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(voice_token))
}

/// A LiveKit access token for a voice channel. Connect to the media URL of
/// the discovery document with it before `expiresAt`.
#[utoipa::path(
    post, path = "/channels/{id}/voice-token",
    operation_id = "createVoiceToken", tag = "voice",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 200, body = VoiceToken),
        (status = 400, body = ErrorBody, description = "The channel is not a voice channel, \
            or the request is malformed (`bad_request`)"),
        (status = 403, response = FeatureDisabled),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn voice_token(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<Json<VoiceToken>, ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let voice = (state.voice.clone()).ok_or_else(|| ApiError::feature_disabled("voice"))?;
    let channel = state
        .db
        .call(move |connection| Ok::<_, ApiError>(channels::get(connection, id)?))
        .await?
        .ok_or_else(|| ApiError::missing("channel"))?;
    if channel.kind != ChannelKind::Voice {
        return Err(ApiError::bad_request("not a voice channel"));
    }
    let now = u64::try_from(unix_time()).unwrap_or_default();
    Ok(Json(voice.token(&session.member, id, now)))
}

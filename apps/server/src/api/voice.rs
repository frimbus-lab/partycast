//! Joining voice channels (`docs/spec/voice.md` §2).

use axum::Json;
use axum::extract::State;
use partycast_protocol::{ChannelKind, VoiceToken};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::visibility::visible_channel;
use super::{ApiError, ApiPath, Authenticated, ErrorBody, Id};
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{FeatureDisabled, NotFound, RateLimited};
use crate::permissions::{self, Permission};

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
    let member_id = session.member.id;
    // Someone who may not join voice, a new member, sees no voice channel.
    if !permissions::allows(session.member.role, Permission::JoinVoice) {
        return Err(ApiError::missing("channel"));
    }
    let channel = state
        .db
        .call(move |connection| visible_channel(connection, member_id, id))
        .await?;
    if channel.kind != ChannelKind::Voice {
        return Err(ApiError::bad_request("not a voice channel"));
    }
    let now = u64::try_from(unix_time()).unwrap_or_default();
    let token = voice.token((&session.member, session.key.id), id, now)?;
    Ok(Json(token))
}

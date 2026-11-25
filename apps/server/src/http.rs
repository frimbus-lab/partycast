use std::sync::Arc;

use axum::extract::{Request, State};
use axum::response::Response;
use axum::routing::{any, get};
use axum::{Json, Router};
use partycast_identity::{PublicKey, SigningKey};
use partycast_protocol::{API_V1, DISCOVERY_PATH, Discovery, MediaInfo, PROTOCOL, ServerInfo};
use tower_http::trace::TraceLayer;

use crate::Config;
use crate::api::{self, ServerIdentity};
use crate::challenges::Challenges;
use crate::db::Database;
use crate::proxy::{SIGNALING_PATH, SignalingProxy};

/// Shared request state.
#[derive(Debug, Clone)]
pub struct AppState {
    discovery: Arc<Discovery>,
    signaling: Option<SignalingProxy>,
    pub(crate) db: Database,
    pub(crate) identity: Arc<ServerIdentity>,
    pub(crate) challenges: Arc<Challenges>,
}

impl AppState {
    /// `livekit_url` is LiveKit's base URL when media is enabled.
    pub fn new(
        config: &Config,
        key: SigningKey,
        db: Database,
        livekit_url: Option<String>,
    ) -> Self {
        let signaling = livekit_url.map(SignalingProxy::new);
        Self {
            discovery: Arc::new(discovery_document(config, &key, signaling.is_some())),
            signaling,
            db,
            identity: Arc::new(ServerIdentity::new(config.origin.clone(), key)),
            challenges: Arc::default(),
        }
    }

    pub fn fingerprint(&self) -> &str {
        self.identity.fingerprint().as_str()
    }
}

pub fn router(state: AppState) -> Router {
    let mut router = Router::new()
        .route(DISCOVERY_PATH, get(discovery))
        .route("/healthz", get(|| async { "ok" }))
        .nest(API_V1, api::router());
    if state.signaling.is_some() {
        router = router
            .route(SIGNALING_PATH, any(signaling))
            .route(&format!("{SIGNALING_PATH}/{{*rest}}"), any(signaling));
    }
    router.layer(TraceLayer::new_for_http()).with_state(state)
}

async fn discovery(State(state): State<AppState>) -> Json<Discovery> {
    Json(Discovery::clone(&state.discovery))
}

async fn signaling(State(state): State<AppState>, request: Request) -> Response {
    let proxy = state
        .signaling
        .expect("route exists only with a signaling proxy");
    proxy.forward(request).await
}

fn discovery_document(config: &Config, key: &SigningKey, media: bool) -> Discovery {
    let public = PublicKey::of(key);
    Discovery {
        protocol: PROTOCOL,
        server: ServerInfo {
            name: config.server_name.clone(),
            key: public.to_string(),
            fingerprint: public.fingerprint().to_string(),
            software_version: env!("CARGO_PKG_VERSION").to_owned(),
        },
        media: media.then_some(MediaInfo { livekit_url: None }),
        access: config.access.clone(),
    }
}

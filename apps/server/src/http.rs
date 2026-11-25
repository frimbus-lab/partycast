use std::sync::Arc;

use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use partycast_identity::{PublicKey, SigningKey};
use partycast_protocol::{DISCOVERY_PATH, Discovery, MediaInfo, PROTOCOL, ServerInfo};
use tower_http::trace::TraceLayer;

use crate::Config;

/// Shared, immutable request state.
#[derive(Debug, Clone)]
pub struct AppState {
    discovery: Arc<Discovery>,
}

impl AppState {
    pub fn new(config: &Config, key: &SigningKey) -> Self {
        Self {
            discovery: Arc::new(discovery_document(config, key)),
        }
    }

    pub fn fingerprint(&self) -> &str {
        &self.discovery.server.fingerprint
    }
}

pub fn router(state: AppState) -> Router {
    Router::new()
        .route(DISCOVERY_PATH, get(discovery))
        .route("/healthz", get(|| async { "ok" }))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

async fn discovery(State(state): State<AppState>) -> Json<Discovery> {
    Json(Discovery::clone(&state.discovery))
}

fn discovery_document(config: &Config, key: &SigningKey) -> Discovery {
    let public = PublicKey::of(key);
    Discovery {
        protocol: PROTOCOL,
        server: ServerInfo {
            name: config.server_name.clone(),
            key: public.to_string(),
            fingerprint: public.fingerprint().to_string(),
            software_version: env!("CARGO_PKG_VERSION").to_owned(),
        },
        media: config
            .livekit_url
            .clone()
            .map(|livekit_url| MediaInfo { livekit_url }),
        access: config.access.clone(),
    }
}

use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Request, State};
use axum::http::Method;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE, RETRY_AFTER};
use axum::response::Response;
use axum::routing::{any, get};
use axum::{Json, Router};
use partycast_identity::{PublicKey, SigningKey};
use partycast_protocol::{
    API_V1, DISCOVERY_PATH, Discovery, IdentityFeature, IdentityInfo, MediaInfo, PROTOCOL,
    ServerInfo,
};
use rusqlite::{Connection, Transaction};
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::Config;
use crate::access::Joins;
use crate::api::{self, ApiError, ServerIdentity};
use crate::attachments::AttachmentsConfig;
use crate::blobs::{BlobStore, FsBlobStore};
use crate::challenges::Challenges;
use crate::client_ip::ClientIpPolicy;
use crate::db::Database;
use crate::decodes::Decodes;
use crate::landing::{self, Landing};
use crate::limits::{Client, Limit, Limiter};
use crate::livekit::LiveKit;
use crate::media::MediaFeatures;
use crate::pairing::{Clock, Relay};
use crate::password::store;
use crate::proxy::{SIGNALING_PATH, SignalingProxy};
use crate::realtime::Hub;
use crate::updates::Updates;
use crate::voice::{self, Voice};
use crate::wall_clock::{SystemWallClock, WallClock};
use crate::watch::Watch;
use crate::watch_page::WatchPage;

/// Attachments streaming to disk at once, at most.
const UPLOADS: usize = 8;

/// The blob store, without the temporary files of writes a crash interrupted.
fn open_blobs(data_dir: &std::path::Path) -> FsBlobStore {
    let store = FsBlobStore::in_data_dir(data_dir);
    match store.sweep_temporary() {
        Ok(0) => {}
        Ok(count) => tracing::info!(count, "removed unfinished blob writes"),
        Err(error) => tracing::warn!(%error, "could not look for unfinished blob writes"),
    }
    store
}

/// How to find each request's client address.
///
/// # Panics
/// When the settings are invalid, which [`Config::load`] rejects.
fn client_ip_policy(config: &Config) -> Arc<ClientIpPolicy> {
    Arc::new(ClientIpPolicy::new(config).expect("Config::load checks the client address settings"))
}

/// Shared request state.
#[derive(Debug, Clone)]
pub struct AppState {
    discovery: Arc<Discovery>,
    signaling: Option<SignalingProxy>,
    pub(crate) db: Database,
    pub(crate) identity: Arc<ServerIdentity>,
    pub(crate) challenges: Arc<Challenges>,
    pub(crate) hub: Arc<Hub>,
    /// The media features offered.
    pub(crate) features: MediaFeatures,
    /// Present when the server offers voice.
    pub(crate) voice: Option<Arc<Voice>>,
    /// Present when the server offers watch links (voice.md §8).
    pub(crate) watch: Option<Arc<Watch>>,
    pub(crate) landing: Arc<Landing>,
    limits: Arc<Limiter>,
    pub(crate) client_ip: Arc<ClientIpPolicy>,
    pub(crate) blobs: Arc<dyn BlobStore>,
    /// Slots for decoding uploaded pictures.
    pub decodes: Decodes,
    /// The host's limits for attachments.
    pub(crate) attachments: AttachmentsConfig,
    /// Slots for attachments streaming to disk; beyond them the server is
    /// busy, so uploads cannot pile up open files and buffers.
    pub(crate) uploads: Decodes,
    /// The newest release the update checks found.
    pub(crate) updates: Updates,
    /// The access modes, and the limits of joins without an invitation.
    pub(crate) joins: Joins,
    /// The pairing relay's open slots.
    pub(crate) relay: Arc<Relay>,
    /// The time the recovery phrase's seven-day rules read, and the time
    /// members join and keys are added and revoked at, which they compare.
    pub(crate) clock: Arc<dyn WallClock>,
}

impl AppState {
    /// `livekit` is used when the configuration turns media on.
    ///
    /// # Panics
    /// When the client address settings are invalid, which
    /// [`Config::load`] rejects.
    pub fn new(config: &Config, key: SigningKey, db: Database, livekit: Option<&LiveKit>) -> Self {
        let livekit = livekit.filter(|_| config.features().voice);
        let features = livekit.map_or(MediaFeatures::CHAT_ONLY, |_| config.features());
        let signaling = livekit.map(|livekit| SignalingProxy::new(livekit.url.clone()));
        let hub = Arc::new(Hub::new(livekit.is_some()));
        let stores = (db.clone(), Arc::clone(&hub));
        let voice = livekit.map(|livekit| start_voice(livekit, &key, features, stores));
        Self {
            discovery: Arc::new(discovery_document(config, &key, features)),
            features,
            watch: watch_links(config, voice.as_ref(), features),
            signaling,
            db,
            identity: Arc::new(ServerIdentity::new(config.origin.clone(), key)),
            challenges: Arc::default(),
            hub,
            voice,
            landing: Arc::new(Landing::new(config)),
            limits: Arc::default(),
            client_ip: client_ip_policy(config),
            blobs: Arc::new(open_blobs(&config.data_dir)),
            decodes: Decodes::default(),
            attachments: config.attachments,
            uploads: Decodes::new(UPLOADS),
            updates: Updates::new(config.update_check),
            joins: Joins::new(&config.access),
            relay: Arc::default(),
            clock: Arc::new(SystemWallClock),
        }
    }

    /// The same server, reading the recovery phrase's time from `clock`, so
    /// tests move time instead of waiting seven days.
    #[must_use]
    pub fn with_wall_clock(self, clock: Arc<dyn WallClock>) -> Self {
        Self { clock, ..self }
    }

    /// Unix seconds, as the recovery phrase's rules read them.
    pub(crate) fn now(&self) -> i64 {
        self.clock.unix_time()
    }

    /// The same server, with a pairing relay that reads the time from
    /// `clock`, so tests move time instead of waiting.
    #[must_use]
    pub fn with_pairing_clock(self, clock: Arc<dyn Clock>) -> Self {
        Self {
            relay: Arc::new(Relay::new(clock)),
            ..self
        }
    }

    /// The pairing relay.
    pub fn relay(&self) -> &Arc<Relay> {
        &self.relay
    }

    /// What `GET /server` reports of the host's attachment limits.
    #[expect(
        clippy::unnecessary_wraps,
        reason = "ServerProfile.attachments is optional on the wire"
    )]
    pub(crate) fn attachment_limits(&self) -> Option<partycast_protocol::AttachmentLimits> {
        Some(self.attachments.limits())
    }

    /// Takes one request from `client`'s allowance under `limit`.
    pub(crate) fn limit(&self, limit: Limit, client: Client) -> Result<(), ApiError> {
        self.limits
            .check(limit, client)
            .map_err(ApiError::rate_limited)
    }

    /// Runs a query that changes nothing.
    pub(crate) async fn read<T, F>(&self, query: F) -> Result<T, ApiError>
    where
        F: FnOnce(&Connection) -> Result<T, ApiError> + Send + 'static,
        T: Send + 'static,
    {
        self.db.call(move |connection| query(connection)).await
    }

    /// Runs `change` in one transaction, commits it, and only then lets
    /// `publish` announce what it returned, while still holding the database:
    /// events are numbered in the order changes are committed. A change that
    /// fails is rolled back, and nothing is published.
    pub(crate) async fn transact<T, R, C, P>(&self, change: C, publish: P) -> Result<R, ApiError>
    where
        C: FnOnce(&Transaction<'_>) -> Result<T, ApiError> + Send + 'static,
        P: FnOnce(&Hub, T) -> R + Send + 'static,
        R: Send + 'static,
    {
        self.write(move |connection, hub| {
            let transaction = connection.transaction()?;
            let changed = change(&transaction)?;
            transaction.commit()?;
            Ok(publish(hub, changed))
        })
        .await
    }

    /// Runs `change` in one transaction and commits it, for a change no
    /// connection is told of.
    pub(crate) async fn commit<T, C>(&self, change: C) -> Result<T, ApiError>
    where
        C: FnOnce(&Transaction<'_>) -> Result<T, ApiError> + Send + 'static,
        T: Send + 'static,
    {
        self.transact(change, |_, changed| changed).await
    }

    /// Runs a change that is not one transaction and then its events, and
    /// publishes while still holding the database, as [`Self::transact`]
    /// does. Publish only after committing.
    pub(crate) async fn write<T, F>(&self, change: F) -> Result<T, ApiError>
    where
        F: FnOnce(&mut Connection, &Hub) -> Result<T, ApiError> + Send + 'static,
        T: Send + 'static,
    {
        let hub = Arc::clone(&self.hub);
        self.db
            .call(move |connection| change(connection, &hub))
            .await
    }

    /// Tells realtime connections to close with "going away".
    pub fn shut_down(&self) {
        self.hub.shut_down();
    }

    /// Waits until every realtime connection has closed, or `limit` passes.
    pub async fn wait_for_disconnects(&self, limit: Duration) {
        let deadline = tokio::time::Instant::now() + limit;
        while self.hub.connections() > 0 && tokio::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    /// What the update checks know; `serve` starts them.
    pub fn updates(&self) -> &Updates {
        &self.updates
    }

    /// The server's name, as the discovery document gives it.
    pub(crate) fn server_name(&self) -> &str {
        &self.discovery.server.name
    }

    pub fn fingerprint(&self) -> &str {
        self.identity.fingerprint().as_str()
    }
}

pub fn router(state: AppState) -> Router {
    let (discovery, _) = discovery_routes().split_for_parts();
    let mut router = discovery
        .merge(landing::router())
        .merge(crate::watch_page::router(Arc::new(WatchPage::for_server(
            &state,
        ))))
        .route("/healthz", get(|| async { "ok" }))
        .merge(voice::routes())
        .nest(API_V1, api::router());
    if state.signaling.is_some() {
        router = router
            .route(SIGNALING_PATH, any(signaling))
            .route(&format!("{SIGNALING_PATH}/{{*rest}}"), any(signaling));
    }
    router
        .layer(cors())
        .layer(TraceLayer::new_for_http().make_span_with(request_span))
        .with_state(state)
}

/// The span of one request: its method and path, never its query, which
/// carries a LiveKit access token on `/rtc` (`?access_token=`).
fn request_span<B>(request: &axum::http::Request<B>) -> tracing::Span {
    tracing::debug_span!(
        "request",
        method = %request.method(),
        path = request.uri().path(),
        version = ?request.version(),
    )
}

/// Voice on `livekit` for the server with `key`.
fn start_voice(
    livekit: &LiveKit,
    key: &SigningKey,
    features: MediaFeatures,
    stores: (Database, Arc<Hub>),
) -> Arc<Voice> {
    let fingerprint = PublicKey::of(key).fingerprint();
    Arc::new(Voice::new(livekit, fingerprint.as_str(), features, stores))
}

/// Watch links, when the server offers voice and the host turned them on.
fn watch_links(
    config: &Config,
    voice: Option<&Arc<Voice>>,
    features: MediaFeatures,
) -> Option<Arc<Watch>> {
    (voice.is_some() && features.watch_links)
        .then(|| Arc::new(Watch::new(config.media.watch_guests())))
}

/// Lets clients on other origins, such as the desktop app's `app://renderer`,
/// call the API. Requests authenticate with a bearer token, never cookies, so
/// a page on another origin gains nothing it could not get with `curl`.
fn cors() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::any())
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
        ])
        .allow_headers([AUTHORIZATION, CONTENT_TYPE])
        .expose_headers([RETRY_AFTER])
        // Chromium caches a preflight for at most two hours.
        .max_age(Duration::from_hours(2))
}

pub(crate) fn discovery_routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(discovery))
}

/// The server's identity, protocol versions, media and access modes.
/// `access` lists `password` exactly when a password is set.
#[utoipa::path(
    get, path = DISCOVERY_PATH,
    operation_id = "getDiscovery", tag = "discovery",
    responses((status = 200, body = Discovery)),
)]
async fn discovery(State(state): State<AppState>) -> Result<Json<Discovery>, ApiError> {
    let password_set = state
        .read(|connection| Ok(store::is_set(connection)?))
        .await?;
    Ok(Json(Discovery {
        access: state.joins.configured.announced(password_set),
        ..Discovery::clone(&state.discovery)
    }))
}

async fn signaling(State(state): State<AppState>, request: Request) -> Response {
    let proxy = state
        .signaling
        .expect("route exists only with a signaling proxy");
    proxy.forward(request).await
}

fn discovery_document(config: &Config, key: &SigningKey, features: MediaFeatures) -> Discovery {
    let public = PublicKey::of(key);
    Discovery {
        protocol: PROTOCOL,
        server: ServerInfo {
            name: config.server_name.clone(),
            key: public.to_string(),
            fingerprint: public.fingerprint().to_string(),
            software_version: env!("CARGO_PKG_VERSION").to_owned(),
        },
        media: features.voice.then(|| MediaInfo {
            // Clients reach LiveKit through this server's own origin, under `/rtc`.
            livekit_url: None,
            features: Some(features.list()),
        }),
        // Filled in per request: the password can change while the server runs.
        access: Vec::new(),
        identity: Some(IdentityInfo {
            features: Some(vec![
                IdentityFeature::Devices,
                IdentityFeature::Pairing,
                IdentityFeature::Inbox,
                IdentityFeature::Recovery,
                IdentityFeature::RecoveryLinks,
            ]),
        }),
    }
}

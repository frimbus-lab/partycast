//! PartyCast server library. The `partycast-server` binary is a thin CLI over it.

pub mod access;
pub mod api;
pub mod archive;
pub mod attachments;
pub mod audit;
pub mod avatars;
pub mod backup;
pub mod bans;
pub mod blobs;
pub mod challenges;
pub mod channels;
pub mod client_ip;
pub mod config;
pub mod db;
pub mod decodes;
pub mod devices;
pub mod doctor;
pub mod enrollment;
pub mod health;
pub mod hosting;
pub mod http;
pub mod inbox;
pub mod invitations;
pub mod keys;
mod landing;
pub mod limits;
pub mod livekit;
pub mod logging;
pub mod media;
pub mod members;
pub mod messages;
pub mod nicknames;
pub mod openapi;
pub mod pairing;
pub mod password;
pub mod permissions;
pub mod proxy;
pub mod realtime;
pub mod recovery;
pub mod server_profile;
pub mod sessions;
pub mod setup;
pub mod supervisor;
pub mod text;
pub mod tls;
pub mod token;
pub mod updates;
pub mod voice;
pub mod wall_clock;
pub mod watch;
mod watch_page;

use anyhow::Context;
use std::sync::Arc;
use std::time::Duration;

use axum::serve::ListenerExt;
use tokio::net::TcpListener;
use tokio::task::JoinHandle;

pub use config::Config;

/// Loads the server identity and database, binds the listener and serves until
/// Ctrl+C or SIGTERM.
///
/// # Errors
/// Fails if the server key, LiveKit secret or database cannot be loaded or
/// created, an import is running on the data directory, the database needs
/// migrating while another server uses it, the address cannot be bound, or
/// the backup passphrase is configured but unreadable.
pub async fn serve(config: Config) -> anyhow::Result<()> {
    let key = keys::load_or_create(&config.data_dir)?;
    let (_lock, db, passphrase) = open_data(&config)?;
    access::warn_if_password_unset(access::Configured::new(&config.access), &db).await?;
    let listener = TcpListener::bind(config.listen)
        .await
        .with_context(|| format!("cannot listen on {}", config.listen))?;
    let (tls_listener, renewal) = start_tls(&config).await?;
    let (livekit, supervisor) = start_media(&config)?;
    let state = http::AppState::new(&config, key, db, livekit.as_ref());
    watch::start(&state).await?;
    let backups = backup::start(&config.data_dir, &config.backup, passphrase);
    let [reconciler, ticker] = start_media_tasks(&state, livekit.is_some());
    let [update_checks, sweeper] = start_checks(&state);
    log_ready(&config, &state);
    let served = run_http(listener, tls_listener, state).await;
    let tasks = [backups, reconciler, ticker, update_checks, renewal, sweeper];
    for task in tasks.into_iter().flatten() {
        task.abort();
    }
    if let Some(supervisor) = supervisor {
        // Dropping the child process kills it.
        supervisor.abort();
        let _ = supervisor.await;
    }
    served
}

/// With media, starts the reconciliation with LiveKit and the watch links'
/// tick.
fn start_media_tasks(state: &http::AppState, media: bool) -> [Option<JoinHandle<()>>; 2] {
    if !media {
        return [None, None];
    }
    [
        Some(tokio::spawn(voice::run_reconciler(state.clone()))),
        Some(tokio::spawn(watch::run_ticker(state.clone()))),
    ]
}

/// Starts the update checks, if configured, and the pairing relay's sweep.
fn start_checks(state: &http::AppState) -> [Option<JoinHandle<()>>; 2] {
    let relay = Arc::clone(state.relay());
    let sweeper = tokio::spawn(pairing::sweep_every_second(relay));
    [updates::start(state.updates()), Some(sweeper)]
}

/// Opens the database, backing it up first if it needs migrating, and
/// returns it with the server's lock and the backup passphrase.
fn open_data(
    config: &Config,
) -> anyhow::Result<(
    archive::ServerLock,
    db::Database,
    Option<archive::Passphrase>,
)> {
    let passphrase =
        archive::Passphrase::configured(config.backup.passphrase_file.as_deref(), |name| {
            std::env::var(name).ok()
        })?;
    let (lock, db) = backup::pre_migration::open_database(
        &config.data_dir,
        &config.backup,
        passphrase.as_ref(),
    )?;
    Ok((lock, db, passphrase))
}

/// Binds the HTTPS listener and starts keeping its certificate current,
/// when `[tls]` is configured.
async fn start_tls(
    config: &Config,
) -> anyhow::Result<(Option<tls::TlsListener>, Option<JoinHandle<()>>)> {
    let Some(tls_config) = &config.tls else {
        return Ok((None, None));
    };
    let started = tls::start(tls_config, &config.origin, &config.data_dir).await?;
    tracing::info!(address = %tls_config.listen, "serving HTTPS");
    Ok((Some(started.listener), Some(started.renewal)))
}

fn log_ready(config: &Config, state: &http::AppState) {
    tracing::info!(
        version = updates::version::CURRENT,
        address = %config.listen,
        origin = %config.origin,
        fingerprint = %state.fingerprint(),
        "partycast-server is ready",
    );
}

/// Serves HTTP, and HTTPS when configured, and sweeps unreferenced files,
/// until a shutdown signal, then closes realtime connections.
async fn run_http(
    listener: TcpListener,
    tls: Option<tls::TlsListener>,
    state: http::AppState,
) -> anyhow::Result<()> {
    let sweep = attachments::sweep::start(&state);
    let router = http::router(state.clone());
    let (stop, stopped) = tokio::sync::watch::channel(false);
    let closer = state.clone();
    tokio::spawn(async move {
        shutdown_signal().await;
        closer.shut_down();
        let _ = stop.send(true);
    });
    let plain = serve_on(listener, router.clone(), stopped.clone());
    let secure = async {
        match tls {
            // `tap_io` gives the TLS listener axum's `ConnectInfo<SocketAddr>`.
            Some(tls) => serve_on(tls.tap_io(|_| ()), router, stopped).await,
            None => Ok(()),
        }
    };
    let served = tokio::try_join!(plain, secure)
        .map(drop)
        .context("server stopped unexpectedly");
    // axum does not wait for upgraded connections; give realtime clients a
    // moment to receive their close frame.
    state.wait_for_disconnects(Duration::from_secs(3)).await;
    sweep.abort();
    served
}

/// Serves `router` on `listener` until `stopped` turns true.
async fn serve_on<L>(
    listener: L,
    router: axum::Router,
    mut stopped: tokio::sync::watch::Receiver<bool>,
) -> std::io::Result<()>
where
    L: axum::serve::Listener<Addr = std::net::SocketAddr>,
    std::net::SocketAddr:
        for<'a> axum::extract::connect_info::Connected<axum::serve::IncomingStream<'a, L>>,
{
    let service = router.into_make_service_with_connect_info::<std::net::SocketAddr>();
    axum::serve(listener, service)
        .with_graceful_shutdown(async move {
            let _ = stopped.wait_for(|stop| *stop).await;
        })
        .await
}

/// Starts or connects to LiveKit when media is configured. Returns how to
/// reach it and, for a managed LiveKit, the task supervising it.
fn start_media(
    config: &Config,
) -> anyhow::Result<(Option<livekit::LiveKit>, Option<JoinHandle<()>>)> {
    let Some(livekit) = config.livekit()? else {
        if config.livekit.is_present() {
            tracing::warn!("every media feature is off, so [livekit] is ignored");
        }
        return Ok((None, None));
    };
    let (livekit, supervisor) = livekit::start(&livekit, &config.data_dir, config.listen)?;
    Ok((Some(livekit), supervisor))
}

/// Creates an invitation from the host's command line and returns its link.
/// Safe to run next to a running server.
///
/// # Errors
/// Fails if the data directory holds no server key or database: a mistyped
/// path must not produce a link to a server that does not exist. Also fails
/// if the database needs migrating, which only `serve` does, after its
/// backup.
pub async fn invite(
    config: &Config,
    invitation: invitations::NewInvitation,
) -> anyhow::Result<String> {
    let key = server_key(config)?;
    let db = db::Database::open_existing(&config.data_dir)?;
    let now = db::unix_time();
    let (_, code) = db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            let (created, code) = invitations::create(&transaction, &invitation, None, now)?;
            audit::record(&transaction, invitations::created(&created, None), now)?;
            transaction.commit()?;
            Ok::<_, anyhow::Error>((created, code))
        })
        .await?;
    let fingerprint = partycast_identity::PublicKey::of(&key).fingerprint();
    Ok(invitations::link(&config.origin, &code, &fingerprint))
}

/// A recovery link the host creates from the command line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HostRecoveryLink {
    pub member_id: u64,
    /// Seconds it stays valid.
    pub lifetime: u64,
    /// Whether redeeming it revokes the member's other keys.
    pub sign_out_devices: bool,
}

/// Creates a recovery link the way an owner would, as the host, revoking
/// the member's earlier one, and returns its web link (ADR 0034).
///
/// # Errors
/// Fails if there is no server in the data directory, no such member, or
/// the lifetime is out of range.
pub async fn recovery_link(config: &Config, link: HostRecoveryLink) -> anyhow::Result<String> {
    let key = server_key(config)?;
    let max = enrollment::RECOVERY_MAX_LIFETIME;
    anyhow::ensure!(
        enrollment::lifetime(Some(link.lifetime), 0, max).is_some(),
        "a recovery link lasts 1 minute to 7 days"
    );
    let db = db::Database::open_existing(&config.data_dir)?;
    let now = db::unix_time();
    let code = link.code(now);
    let (_, secret) = db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            let found = members::get(&transaction, code.member_id)?.is_some();
            anyhow::ensure!(found, "no member has the id {}", code.member_id);
            let issued = enrollment::issue_recovery(&transaction, &code, now)?;
            transaction.commit()?;
            Ok(issued)
        })
        .await?;
    let identity = api::ServerIdentity::new(config.origin.clone(), key);
    Ok(identity.recovery_link(secret).web_link())
}

impl HostRecoveryLink {
    const fn code(self, now: i64) -> enrollment::NewCode {
        enrollment::NewCode {
            member_id: self.member_id,
            kind: enrollment::Kind::Recovery,
            created_by: None,
            created_by_key: None,
            expires_at: now + self.lifetime.cast_signed(),
            sign_out_devices: self.sign_out_devices,
        }
    }
}

/// The server's key, which the host's commands need.
fn server_key(config: &Config) -> anyhow::Result<partycast_identity::SigningKey> {
    keys::load(&config.data_dir).with_context(|| {
        format!(
            "no server in {}; check data_dir, or start the server once to create it",
            config.data_dir.display()
        )
    })
}

/// Resolves on Ctrl+C, or on SIGTERM from systemd, Docker or Kubernetes.
async fn shutdown_signal() {
    let interrupt = async {
        if let Err(error) = tokio::signal::ctrl_c().await {
            tracing::error!(%error, "cannot listen for Ctrl+C");
            std::future::pending::<()>().await;
        }
    };
    tokio::select! {
        () = interrupt => {}
        () = terminate() => {}
    }
    tracing::info!("shutting down");
}

#[cfg(unix)]
async fn terminate() {
    use tokio::signal::unix::{SignalKind, signal};
    match signal(SignalKind::terminate()) {
        Ok(mut stream) => {
            stream.recv().await;
        }
        Err(error) => {
            tracing::error!(%error, "cannot listen for SIGTERM");
            std::future::pending::<()>().await;
        }
    }
}

#[cfg(not(unix))]
async fn terminate() {
    std::future::pending::<()>().await;
}

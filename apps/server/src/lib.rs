//! PartyCast server library. The `partycast-server` binary is a thin CLI over it.

pub mod api;
pub mod archive;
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
pub mod health;
pub mod http;
pub mod invitations;
pub mod keys;
mod landing;
pub mod limits;
pub mod livekit;
pub mod media;
pub mod members;
pub mod messages;
pub mod nicknames;
pub mod openapi;
pub mod permissions;
pub mod proxy;
pub mod realtime;
pub mod server_profile;
pub mod sessions;
pub mod supervisor;
pub mod text;
pub mod token;
pub mod updates;
pub mod voice;

use anyhow::Context;
use std::time::Duration;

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
    let passphrase = archive::Passphrase::from_env(|name| std::env::var(name).ok())?;
    let (_lock, db) = backup::pre_migration::open_database(
        &config.data_dir,
        &config.backup,
        passphrase.as_ref(),
    )?;
    let listener = TcpListener::bind(config.listen)
        .await
        .with_context(|| format!("cannot listen on {}", config.listen))?;
    let (livekit, supervisor) = start_media(&config)?;
    let state = http::AppState::new(&config, key, db, livekit.as_ref());
    let backups = backup::start(&config.data_dir, &config.backup, passphrase);
    let reconciler = livekit
        .is_some()
        .then(|| tokio::spawn(voice::run_reconciler(state.clone())));
    let update_checks = updates::start(state.updates());
    log_ready(&config, &state);
    let served = run_http(listener, state).await;
    for task in [backups, reconciler, update_checks].into_iter().flatten() {
        task.abort();
    }
    if let Some(supervisor) = supervisor {
        // Dropping the child process kills it.
        supervisor.abort();
        let _ = supervisor.await;
    }
    served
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

/// Serves HTTP until a shutdown signal, then closes realtime connections.
async fn run_http(listener: TcpListener, state: http::AppState) -> anyhow::Result<()> {
    let router = http::router(state.clone());
    let service = router.into_make_service_with_connect_info::<std::net::SocketAddr>();
    let closer = state.clone();
    let served = axum::serve(listener, service)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            closer.shut_down();
        })
        .await
        .context("server stopped unexpectedly");
    // axum does not wait for upgraded connections; give realtime clients a
    // moment to receive their close frame.
    state.wait_for_disconnects(Duration::from_secs(3)).await;
    served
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
    let key = keys::load(&config.data_dir).with_context(|| {
        format!(
            "no server in {}; check data_dir, or start the server once to create it",
            config.data_dir.display()
        )
    })?;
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

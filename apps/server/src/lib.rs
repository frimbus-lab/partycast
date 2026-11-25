//! PartyCast server library. The `partycast-server` binary is a thin CLI over it.

pub mod api;
pub mod challenges;
pub mod channels;
pub mod config;
pub mod db;
pub mod http;
pub mod invitations;
pub mod keys;
pub mod livekit;
pub mod members;
pub mod messages;
pub mod permissions;
pub mod proxy;
pub mod sessions;
pub mod supervisor;
pub mod text;
pub mod token;

use anyhow::Context;
use tokio::net::TcpListener;

pub use config::Config;

/// Loads the server identity and database, binds the listener and serves until
/// Ctrl+C or SIGTERM.
///
/// # Errors
/// Fails if the server key, LiveKit secret or database cannot be loaded or
/// created, or the address cannot be bound.
pub async fn serve(config: Config) -> anyhow::Result<()> {
    let key = keys::load_or_create(&config.data_dir)?;
    let db = db::Database::open(&config.data_dir)?;
    let listener = TcpListener::bind(config.listen)
        .await
        .with_context(|| format!("cannot listen on {}", config.listen))?;
    let (livekit, supervisor) = match &config.livekit {
        Some(livekit) => {
            let (livekit, supervisor) = livekit::start(livekit, &config.data_dir)?;
            (Some(livekit), supervisor)
        }
        None => (None, None),
    };
    let state = http::AppState::new(&config, key, db, livekit.map(|l| l.url));
    tracing::info!(
        address = %config.listen,
        origin = %config.origin,
        fingerprint = %state.fingerprint(),
        "partycast-server is ready",
    );
    let served = axum::serve(listener, http::router(state))
        .with_graceful_shutdown(shutdown_signal())
        .await
        .context("server stopped unexpectedly");
    if let Some(supervisor) = supervisor {
        // Dropping the child process kills it.
        supervisor.abort();
        let _ = supervisor.await;
    }
    served
}

/// Creates an invitation from the host's command line and returns its link.
/// Safe to run next to a running server.
///
/// # Errors
/// Fails if the data directory holds no server key or database: a mistyped
/// path must not produce a link to a server that does not exist.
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
        .call(move |connection| invitations::create(connection, &invitation, None, now))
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

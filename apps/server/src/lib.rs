//! PartyCast server library. The `partycast-server` binary is a thin CLI over it.

pub mod config;
pub mod http;
pub mod keys;
pub mod livekit;
pub mod proxy;
pub mod supervisor;

use anyhow::Context;
use tokio::net::TcpListener;

pub use config::Config;

/// Loads the server identity, binds the listener and serves until Ctrl+C or SIGTERM.
///
/// # Errors
/// Fails if the server key or LiveKit secret cannot be loaded or created, or the
/// address cannot be bound.
pub async fn serve(config: Config) -> anyhow::Result<()> {
    let key = keys::load_or_create(&config.data_dir)?;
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
    let state = http::AppState::new(&config, &key, livekit.map(|l| l.url));
    tracing::info!(
        address = %config.listen,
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

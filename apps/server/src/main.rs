use std::path::PathBuf;

use clap::{Parser, Subcommand};
use partycast_identity::PublicKey;
use partycast_server::{Config, keys};
use tracing_subscriber::EnvFilter;

/// Self-hostable PartyCast community server.
#[derive(Debug, Parser)]
#[command(version, about)]
struct Cli {
    /// Configuration file (TOML). `PARTYCAST_*` environment variables override it.
    #[arg(long, global = true, env = "PARTYCAST_CONFIG")]
    config: Option<PathBuf>,
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Run the server until Ctrl+C or SIGTERM.
    Serve,
    /// Print this server's fingerprint. Never creates a key.
    Fingerprint,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let config = Config::load(cli.config.as_deref())?;
    match cli.command {
        Command::Serve => partycast_server::serve(config).await,
        Command::Fingerprint => {
            let key = keys::load(&config.data_dir)?;
            println!("{}", PublicKey::of(&key).fingerprint());
            Ok(())
        }
    }
}

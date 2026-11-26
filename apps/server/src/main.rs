use std::path::PathBuf;

use clap::{Args, Parser, Subcommand, ValueEnum};
use partycast_identity::PublicKey;
use partycast_protocol::Role;
use partycast_server::invitations::NewInvitation;
use partycast_server::{Config, db, health, keys};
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
    /// Exit 0 if the server on the configured `listen` address answers
    /// `/healthz` within 2 seconds, otherwise 1. For container health checks.
    Healthcheck,
    /// Manage invitations from the host's shell.
    #[command(subcommand)]
    Invite(InviteCommand),
}

#[derive(Debug, Subcommand)]
enum InviteCommand {
    /// Create an invitation and print its link.
    Create(InviteArgs),
}

#[derive(Debug, Args)]
struct InviteArgs {
    /// Role of whoever joins with it. An `owner` invitation also lets a host who
    /// lost access join again, as a new owner member.
    #[arg(long, value_enum, default_value_t = RoleArg::Member)]
    role: RoleArg,
    /// How many people can join with it [default: 1 for owner, otherwise unlimited]
    #[arg(long, value_parser = clap::value_parser!(u32).range(1..))]
    uses: Option<u32>,
    /// How long it stays valid, such as `12h` or `7d`, or `never`.
    #[arg(long, default_value = "7d", value_parser = parse_lifetime)]
    expires: Lifetime,
}

#[derive(Debug, Clone, Copy, ValueEnum)]
enum RoleArg {
    Owner,
    Admin,
    Moderator,
    Member,
}

/// Seconds, or `None` for `never`.
#[derive(Debug, Clone, Copy)]
struct Lifetime(Option<i64>);

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    // Logs go to stderr so commands like `invite create` print only their result.
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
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
        Command::Healthcheck => health::check(health::probe_address(config.listen)),
        Command::Invite(InviteCommand::Create(args)) => {
            let link = partycast_server::invite(&config, args.invitation()).await?;
            println!("{link}");
            Ok(())
        }
    }
}

impl InviteArgs {
    fn invitation(&self) -> NewInvitation {
        let role = match self.role {
            RoleArg::Owner => Role::Owner,
            RoleArg::Admin => Role::Admin,
            RoleArg::Moderator => Role::Moderator,
            RoleArg::Member => Role::Member,
        };
        let max_uses = self.uses.or((role == Role::Owner).then_some(1));
        NewInvitation {
            role,
            max_uses,
            expires_at: self.expires.0.map(|seconds| db::unix_time() + seconds),
        }
    }
}

fn parse_lifetime(text: &str) -> Result<Lifetime, String> {
    const MAX_DAYS: i64 = 365;
    if text == "never" {
        return Ok(Lifetime(None));
    }
    let invalid = || format!("`{text}` is not a lifetime like 12h, 7d or never");
    let (number, unit_seconds) = if let Some(hours) = text.strip_suffix('h') {
        (hours, 3600)
    } else {
        (text.strip_suffix('d').ok_or_else(invalid)?, 86_400)
    };
    let number: i64 = number.parse().map_err(|_| invalid())?;
    let seconds = number.saturating_mul(unit_seconds);
    if !(1..=MAX_DAYS * 86_400).contains(&seconds) {
        return Err(format!("the lifetime must be between 1h and {MAX_DAYS}d"));
    }
    Ok(Lifetime(Some(seconds)))
}

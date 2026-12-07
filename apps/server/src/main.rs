use std::io::{self, IsTerminal, Write};
use std::path::{Path, PathBuf};

use anyhow::ensure;
use clap::{Args, Parser, Subcommand, ValueEnum};
use partycast_identity::PublicKey;
use partycast_protocol::Role;
use partycast_server::archive::{self, Manifest, Passphrase};
use partycast_server::config::Storage;
use partycast_server::invitations::NewInvitation;
use partycast_server::{Config, db, health, keys};
use tracing_subscriber::EnvFilter;

mod cli_backup;
mod cli_recovery;
mod cli_updates;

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
    /// Create recovery links for members who lost every device.
    #[command(subcommand)]
    RecoveryLink(cli_recovery::RecoveryLinkCommand),
    /// Set or remove the server password, with which people join without an
    /// invitation. Members who already joined are not affected.
    #[command(subcommand)]
    Password(PasswordCommand),
    /// Write an encrypted archive of the whole server to FILE, or to standard
    /// output for `-`. Safe while the server runs. The passphrase comes from `PARTYCAST_BACKUP_PASSPHRASE`,
    /// `PARTYCAST_BACKUP_PASSPHRASE_FILE` or a prompt.
    Export {
        /// The archive to create, such as `partycast.tar.zst.age`; it must not
        /// exist.
        file: PathBuf,
    },
    /// Restore an archive into the data directory. Stop the server first.
    Import {
        /// The archive to restore, or `-` for standard input.
        file: PathBuf,
        /// Overwrite the server data already in the data directory.
        #[arg(long)]
        replace: bool,
    },
    /// Write a backup into `backup.dir` now and delete the oldest beyond
    /// `backup.keep`. Safe while the server runs. `backup verify FILE`
    /// checks that a backup can be restored.
    Backup {
        #[command(subcommand)]
        command: Option<cli_backup::BackupCommand>,
    },
    /// Print this version and the newest stable release on GitHub Releases.
    /// Exits 1 if GitHub cannot be reached. Ignores `update_check`.
    UpdateCheck,
    /// Replace this executable with the newest release from GitHub Releases,
    /// after checking its SHA-256 checksum, then ask for a restart. Only for
    /// the static Linux binaries; refuses to run in a container.
    SelfUpdate,
    /// Go back to the release kept as `<executable>.previous`, restoring the
    /// backup taken before the newer one migrated the database, if it did.
    /// Stop the server first.
    Rollback {
        /// Do not ask before rolling back.
        #[arg(long)]
        yes: bool,
    },
    /// Set this machine up as a server, step by step: DNS, firewall, TLS,
    /// configuration, systemd, and the owner's invitation. Run as root.
    Setup(partycast_server::setup::SetupArgs),
    /// Check this server and say what to fix. Changes nothing; exits 1 if a
    /// check fails.
    Doctor(partycast_server::doctor::DoctorArgs),
    /// Check a server from outside, as members reach it: DNS, HTTPS and its
    /// certificate, and the media ports. Run it on another computer.
    ///
    /// Media is tested at the server's hostname unless --media-host names
    /// another, as when HTTPS goes through a proxy or CDN and media goes to
    /// a DNS-only name or an external LiveKit:
    ///
    ///   partycast-server probe chat.example.com --media-host media.example.com --turn-tls-port 5349
    Probe(partycast_server::doctor::outside::ProbeArgs),
}

#[derive(Debug, Subcommand)]
enum InviteCommand {
    /// Create an invitation and print its link.
    Create(InviteArgs),
}

#[derive(Debug, Subcommand)]
enum PasswordCommand {
    /// Set or change the password. It is asked for twice on a terminal, or
    /// read from the first line of standard input, never from an argument.
    Set {
        /// The role of people who join with it [default: unchanged, at first
        /// new-member, who wait for approval in the welcome channel]
        #[arg(long, value_enum)]
        role: Option<PasswordRoleArg>,
    },
    /// Remove the password.
    Remove,
}

#[derive(Debug, Clone, Copy, ValueEnum)]
enum PasswordRoleArg {
    NewMember,
    Member,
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
    let config = cli.config.or_else(default_config);
    run(cli.command, config.as_deref()).await
}

/// Runs `command` with the configuration at `path`, if any.
#[expect(
    clippy::too_many_lines,
    reason = "a flat list: one arm for each command"
)]
async fn run(command: Command, path: Option<&Path>) -> anyhow::Result<()> {
    match command {
        Command::Serve => partycast_server::serve(Config::load(path)?).await,
        Command::Fingerprint => {
            let key = keys::load(&Config::load(path)?.data_dir)?;
            println!("{}", PublicKey::of(&key).fingerprint());
            Ok(())
        }
        Command::Healthcheck => health::check(health::probe_address(Config::load(path)?.listen)),
        Command::Invite(InviteCommand::Create(args)) => {
            let link = partycast_server::invite(&Config::load(path)?, args.invitation()).await?;
            println!("{link}");
            Ok(())
        }
        Command::RecoveryLink(command) => cli_recovery::run(&Config::load(path)?, command).await,
        Command::Password(command) => password(&Storage::load(path)?, command).await,
        Command::Export { file } => export(&Storage::load(path)?, &file),
        Command::Import { file, replace } => import(&Storage::load(path)?, &file, replace),
        Command::Backup { command } => cli_backup::run(path, command).await,
        Command::UpdateCheck => cli_updates::check(&mut io::stdout()).await,
        Command::SelfUpdate => cli_updates::self_update(&mut io::stdout()).await,
        // The self-hosting toolkit (ADR 0026).
        Command::Rollback { yes } => cli_updates::rollback(path, yes),
        Command::Setup(args) => {
            exit_unless(partycast_server::setup::run(&args)?);
            Ok(())
        }
        Command::Doctor(args) => {
            exit_unless(partycast_server::doctor::run(path, &args).await?);
            Ok(())
        }
        Command::Probe(args) => probe(&args),
    }
}

async fn password(storage: &Storage, command: PasswordCommand) -> anyhow::Result<()> {
    use partycast_server::password::host;
    match command {
        PasswordCommand::Set { role } => {
            let role = role.map(|role| match role {
                PasswordRoleArg::NewMember => Role::NewMember,
                PasswordRoleArg::Member => Role::Member,
            });
            let role = host::set(&storage.data_dir, host::read_new()?, role).await?;
            println!(
                "The server password is set; people who join with it get the role {}.",
                role.as_str()
            );
        }
        PasswordCommand::Remove => {
            let removed = host::remove(&storage.data_dir).await?;
            println!(
                "{}",
                if removed {
                    "The server password is removed."
                } else {
                    "No server password was set."
                }
            );
        }
    }
    Ok(())
}

/// `/etc/partycast/partycast.toml`, the file `setup` writes, when neither
/// `--config` nor `PARTYCAST_CONFIG` names one and it exists.
fn default_config() -> Option<PathBuf> {
    let path = PathBuf::from(partycast_server::hosting::CONFIG_FILE);
    path.is_file().then_some(path)
}

/// Exits with status 1 when a check or step failed.
fn exit_unless(ok: bool) {
    if !ok {
        std::process::exit(1);
    }
}

fn probe(args: &partycast_server::doctor::outside::ProbeArgs) -> anyhow::Result<()> {
    use partycast_server::doctor::outside;
    let network = partycast_server::hosting::network::RealNetwork;
    finish(
        &outside::probe(&args.target, &args.media, &network),
        args.json,
    )
}

/// Prints a report, as JSON for scripts or as text, and exits 1 if a check
/// failed.
fn finish(report: &partycast_server::doctor::report::Report, json: bool) -> anyhow::Result<()> {
    if json {
        println!("{}", serde_json::to_string_pretty(report)?);
    } else {
        println!("{}", report.text());
    }
    exit_unless(!report.failed());
    Ok(())
}

/// `-` for standard input or output, as `docker exec` and `docker run` need.
fn is_stdio(file: &Path) -> bool {
    file == Path::new("-")
}

fn export(storage: &Storage, file: &Path) -> anyhow::Result<()> {
    let passphrase = Passphrase::for_command(storage.backup.passphrase_file.as_deref(), true)?;
    if !is_stdio(file) {
        let manifest = archive::export(&storage.data_dir, file, &passphrase)?;
        println!(
            "Exported {} to {}",
            storage.data_dir.display(),
            file.display()
        );
        return describe(&mut io::stdout(), &manifest);
    }
    let stdout = io::stdout();
    ensure!(
        !stdout.is_terminal(),
        "standard output is a terminal; redirect it to a file: export - > partycast.tar.zst.age"
    );
    let manifest = archive::export_to(&storage.data_dir, stdout.lock(), &passphrase)?;
    eprintln!("Exported {} to standard output", storage.data_dir.display());
    describe(&mut io::stderr(), &manifest)
}

fn import(storage: &Storage, file: &Path, replace: bool) -> anyhow::Result<()> {
    let passphrase = Passphrase::for_command(storage.backup.passphrase_file.as_deref(), false)?;
    let manifest = if is_stdio(file) {
        archive::import_from(&storage.data_dir, io::stdin().lock(), &passphrase, replace)?
    } else {
        archive::import(&storage.data_dir, file, &passphrase, replace)?
    };
    let source = if is_stdio(file) {
        "standard input".into()
    } else {
        file.display().to_string()
    };
    println!("Imported {source} into {}", storage.data_dir.display());
    describe(&mut io::stdout(), &manifest)
}

/// What an archive holds, for the operator.
fn describe(out: &mut dyn Write, manifest: &Manifest) -> anyhow::Result<()> {
    let records: u64 = manifest.records.values().sum();
    writeln!(out, "  fingerprint     {}", manifest.fingerprint)?;
    writeln!(out, "  schema version  {}", manifest.schema_version)?;
    writeln!(
        out,
        "  records         {records} in {} tables",
        manifest.records.len()
    )?;
    writeln!(out, "  files           {}", manifest.files.len())?;
    Ok(())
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

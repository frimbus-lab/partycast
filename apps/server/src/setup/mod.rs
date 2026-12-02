//! `partycast-server setup`: the guided setup of a server on a Linux host
//! (ADR 0026). Every step says what it will change before changing it, and
//! can be declined; a declined or failed step says what to do by hand. With
//! `--answers` and `--yes` it runs unattended, as cloud-init does.

pub mod change;
pub mod files;
pub mod plan;
pub mod prompt;
mod qr;
mod service;
pub mod steps;

use std::path::PathBuf;

use anyhow::ensure;
use clap::ValueEnum;

use crate::hosting::host::Host;
use crate::hosting::network::Network;
use crate::hosting::probe::Probes;
use change::Outcome;
use plan::Answers;
use prompt::Prompter;
use steps::{Done, Steps};

/// The steps, in the order they run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum Step {
    User,
    Directories,
    Network,
    Dns,
    Firewall,
    Backups,
    Config,
    Service,
    Health,
    Invite,
}

impl Step {
    pub const ALL: [Self; 10] = [
        Self::User,
        Self::Directories,
        Self::Network,
        Self::Dns,
        Self::Firewall,
        Self::Backups,
        Self::Config,
        Self::Service,
        Self::Health,
        Self::Invite,
    ];

    fn name(self) -> String {
        self.to_possible_value()
            .map_or_else(String::new, |value| value.get_name().to_owned())
    }
}

/// `setup`'s flags. Answers given here override `--answers`.
#[derive(Debug, Clone, Default, clap::Args)]
pub struct SetupArgs {
    /// An answers file (TOML) for unattended runs; deploy/install/answers.example.toml.
    #[arg(long)]
    pub answers: Option<PathBuf>,
    /// Consent to every step without asking. Every question then needs an
    /// answer from the file or a flag, or has a default.
    #[arg(long)]
    pub yes: bool,
    /// Show what each step would change, and change nothing.
    #[arg(long)]
    pub dry_run: bool,
    /// Print the systemd unit for these answers, and change nothing.
    #[arg(long)]
    pub print_unit: bool,
    /// Steps to leave out, comma-separated.
    #[arg(long, value_enum, value_delimiter = ',')]
    pub skip: Vec<Step>,
    /// Run only these steps, comma-separated.
    #[arg(long, value_enum, value_delimiter = ',')]
    pub only: Vec<Step>,
    /// The name members reach the server at, such as chat.example.com.
    #[arg(long)]
    pub hostname: Option<String>,
    /// The community's name.
    #[arg(long)]
    pub server_name: Option<String>,
    /// `acme` (the server's own Let's Encrypt certificate) or `proxy`.
    #[arg(long)]
    pub tls: Option<String>,
    /// Contact address for Let's Encrypt.
    #[arg(long)]
    pub acme_email: Option<String>,
    /// With `--tls proxy`: `local` or `cloudflare`.
    #[arg(long)]
    pub proxy: Option<String>,
    /// Voice, cameras and screen sharing: true or false.
    #[arg(long)]
    pub voice: Option<bool>,
    /// Generate a backup passphrase: true or false.
    #[arg(long)]
    pub backups: Option<bool>,
}

impl SetupArgs {
    fn flags(&self) -> Answers {
        Answers {
            hostname: self.hostname.clone(),
            server_name: self.server_name.clone(),
            tls: self.tls.clone(),
            acme_email: self.acme_email.clone(),
            proxy: self.proxy.clone(),
            voice: self.voice,
            backups: self.backups,
        }
    }

    /// The answers file, if given, with the flags over it.
    fn answers(&self) -> anyhow::Result<Answers> {
        let file = match &self.answers {
            Some(path) => Answers::read(path)?,
            None => Answers::default(),
        };
        Ok(file.overridden_by(self.flags()))
    }

    fn runs(&self, step: Step) -> bool {
        !self.skip.contains(&step) && (self.only.is_empty() || self.only.contains(&step))
    }
}

/// The machine `setup` works on.
#[allow(missing_debug_implementations)]
pub struct Machine<'a> {
    pub host: &'a dyn Host,
    pub network: &'a dyn Network,
    pub probes: &'a dyn Probes,
    pub binary: PathBuf,
}

/// Runs `setup` on this machine. Returns whether every step succeeded.
///
/// # Errors
/// Fails if the answers are invalid, or setup is not run as root.
#[cfg(unix)]
pub fn run(args: &SetupArgs) -> anyhow::Result<bool> {
    use crate::hosting::{host::RealHost, network::RealNetwork, probe::RealProbes};
    let machine = Machine {
        host: &RealHost,
        network: &RealNetwork,
        probes: &RealProbes,
        binary: std::env::current_exe()?,
    };
    if args.yes {
        run_on(args, &machine, &mut prompt::Unattended)
    } else {
        run_on(args, &machine, &mut prompt::Terminal)
    }
}

/// `setup` configures a Linux host: a service account, its firewall and a
/// systemd service. Elsewhere it says so and changes nothing.
///
/// # Errors
/// Always, on this platform.
#[cfg(not(unix))]
pub fn run(_args: &SetupArgs) -> anyhow::Result<bool> {
    anyhow::bail!(
        "setup configures a Linux host (a service account, its firewall and a systemd service); \
         run it on the Linux machine that will host the server"
    )
}

/// Runs `setup` on `machine`, asking `prompter`.
///
/// # Errors
/// As [`run`].
pub fn run_on(
    args: &SetupArgs,
    machine: &Machine<'_>,
    prompter: &mut dyn Prompter,
) -> anyhow::Result<bool> {
    ensure!(
        args.dry_run || args.print_unit || machine.host.is_root(),
        "setup changes the system, so run it as root: sudo partycast-server setup \
         (or add --dry-run to see what it would do)"
    );
    let answers = args.answers()?;
    if !args.print_unit {
        prompter.say("PartyCast setup. Each step says what it will change, and asks first.\n");
    }
    let livekit_found = machine.host.which("livekit-server").is_some();
    let plan = plan::resolve(&answers, prompter, machine.binary.clone(), livekit_found)?;
    if args.print_unit {
        print!("{}", files::unit(&plan));
        return Ok(true);
    }
    let mut steps = Steps {
        plan: &plan,
        host: machine.host,
        network: machine.network,
        prompter,
        dry_run: args.dry_run,
        public: None,
    };
    let mut results = Vec::new();
    for step in Step::ALL.into_iter().filter(|&step| args.runs(step)) {
        steps.prompter.say(&format!("\n== {} ==", step.name()));
        results.push((step, perform(&mut steps, step, machine.probes)?));
    }
    Ok(summarize(steps.prompter, &results))
}

fn perform(steps: &mut Steps<'_>, step: Step, probes: &dyn Probes) -> anyhow::Result<Done> {
    Ok(match step {
        Step::User => steps.user(),
        Step::Directories => steps.directories(),
        Step::Network => steps.network(),
        Step::Dns => steps.dns(),
        Step::Firewall => steps.firewall(),
        Step::Backups => steps.backups()?,
        Step::Config => steps.config()?,
        Step::Service => steps.service(),
        Step::Health if steps.dry_run => Done::Unchanged,
        Step::Health => steps.health(probes),
        Step::Invite => steps.invite()?,
    })
}

/// Prints one line per step; returns whether none failed.
fn summarize(prompter: &mut dyn Prompter, results: &[(Step, Done)]) -> bool {
    prompter.say("\n== summary ==");
    let mut ok = true;
    for (step, done) in results {
        let word = match done {
            Done::Offered(Outcome::Applied) => "done",
            Done::Offered(Outcome::Shown) => "shown (dry run)",
            Done::Offered(Outcome::Declined) => "skipped by you",
            Done::Offered(Outcome::Failed) => "FAILED",
            Done::Unchanged => "nothing to change",
            Done::Checked(true) => "ok",
            Done::Checked(false) => "needs attention",
        };
        ok &= !matches!(done, Done::Offered(Outcome::Failed));
        prompter.say(&format!("  {:<12} {word}", step.name()));
    }
    prompter.say("\n`partycast-server doctor` checks the server at any time.");
    ok
}

#[cfg(test)]
mod tests;

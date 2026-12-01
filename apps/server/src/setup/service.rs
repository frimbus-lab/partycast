//! The last steps: the configuration, the service, its health, and the
//! owner's invitation.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use anyhow::Context;
use figment::providers::{Format, Toml};

use super::change::{Action, Change, Outcome};
use super::files;
use super::qr;
use super::steps::{Done, Steps};
use crate::hosting::{self, probe::Probes};

/// The plain listener `setup` configures.
pub const LISTEN: ([u8; 4], u16) = ([127, 0, 0, 1], 8480);

impl Steps<'_> {
    /// Writes the configuration file, keeping a different one as
    /// `.previous`.
    ///
    /// # Errors
    /// Fails if setup built a configuration the server would refuse.
    pub fn config(&mut self) -> anyhow::Result<Done> {
        let toml = files::config(self.plan);
        files::check(&toml).context("setup built an invalid configuration; please report this")?;
        let path = PathBuf::from(hosting::CONFIG_FILE);
        let existing = self.host.read(&path);
        if existing.as_deref() == Some(toml.as_str()) {
            self.prompter
                .say(&format!("{} is up to date.", path.display()));
            return Ok(Done::Unchanged);
        }
        let mut summary = format!("Writes the server's configuration, {}.", path.display());
        let mut actions = Vec::new();
        if let Some(existing) = &existing {
            self.keep_previous(existing, &mut summary, &mut actions);
        }
        actions.push(Action::Write {
            path,
            contents: toml,
            mode: 0o640,
            owner: Some(format!("root:{}", hosting::USER)),
            secret: false,
        });
        Ok(self.offer_change(&Change::new(summary, actions)))
    }

    /// Keeps the `existing` configuration as `.previous`, and warns when
    /// the origin changes.
    fn keep_previous(&self, existing: &str, summary: &mut String, actions: &mut Vec<Action>) {
        let previous = format!("{}.previous", hosting::CONFIG_FILE);
        actions.push(Action::run(&["cp", "-p", hosting::CONFIG_FILE, &previous]));
        summary.push_str(" The current one is kept as partycast.toml.previous.");
        if origin(existing).as_deref() != Some(self.plan.origin().as_str()) {
            summary.push_str(
                " The origin changes, so every invitation made so far stops working \
                 and members must be invited again.",
            );
        }
    }

    /// Installs, enables and (re)starts the systemd service.
    pub fn service(&mut self) -> Done {
        if !self.host.has_systemd() {
            self.prompter.say(&format!(
                "systemd does not manage this machine, so no service was installed. Start the \
                 server some other way, as the {user} account:\n  \
                 runuser -u {user} -- {binary} --config {config} serve",
                user = hosting::USER,
                binary = self.plan.binary.display(),
                config = hosting::CONFIG_FILE,
            ));
            return Done::Checked(false);
        }
        let mut actions = self.unit_actions();
        actions.push(Action::run(&["systemctl", "enable", hosting::SERVICE]));
        actions.push(Action::run(&["systemctl", "restart", hosting::SERVICE]));
        let summary = format!(
            "Installs the {} service: it runs as {}, sees the file system read-only except its \
             data, and may bind port 443 and nothing more. Then enables it at boot and starts it.",
            hosting::SERVICE,
            hosting::USER
        );
        self.offer_change(&Change::new(summary, actions))
    }

    /// Writes and checks the unit, unless it is already as it should be.
    fn unit_actions(&self) -> Vec<Action> {
        let unit = files::unit(self.plan);
        if self
            .host
            .read(&PathBuf::from(hosting::UNIT_FILE))
            .as_deref()
            == Some(unit.as_str())
        {
            return Vec::new();
        }
        let mut actions = vec![Action::Write {
            path: hosting::UNIT_FILE.into(),
            contents: unit,
            mode: 0o644,
            owner: None,
            secret: false,
        }];
        if self.host.which("systemd-analyze").is_some() {
            actions.push(Action::run(&[
                "systemd-analyze",
                "verify",
                hosting::UNIT_FILE,
            ]));
        }
        actions.push(Action::run(&["systemctl", "daemon-reload"]));
        actions
    }

    /// Waits for the server to answer, then for its certificate.
    pub fn health(&mut self, probes: &dyn Probes) -> Done {
        let listen = SocketAddr::from(LISTEN);
        if !Self::wait(probes, Duration::from_secs(60), || probes.healthy(listen)) {
            self.prompter.say(&format!(
                "The server did not answer on 127.0.0.1:8480 within a minute. Read its log with \
                 `journalctl -u {} -n 50`, and run `partycast-server doctor`.",
                hosting::SERVICE
            ));
            return Done::Checked(false);
        }
        self.prompter.say("The server is running.");
        if !self.plan.serves_https() {
            return Done::Checked(true);
        }
        self.prompter
            .say("Waiting for its Let's Encrypt certificate…");
        let host = self.plan.hostname.clone();
        let https = SocketAddr::from(([127, 0, 0, 1], 443));
        let ok = Self::wait(probes, Duration::from_secs(180), || {
            probes.certificate(https, &host).is_ok()
        });
        self.prompter.say(if ok {
            "The server has its certificate."
        } else {
            "No certificate yet. The server keeps trying; `partycast-server doctor` shows \
             what blocks it, most often DNS or port 443."
        });
        Done::Checked(ok)
    }

    fn wait(probes: &dyn Probes, limit: Duration, mut ready: impl FnMut() -> bool) -> bool {
        let step = Duration::from_secs(2);
        let mut waited = Duration::ZERO;
        loop {
            if ready() {
                return true;
            }
            if waited >= limit {
                return false;
            }
            probes.pause(step);
            waited += step;
        }
    }

    /// Creates a single-use owner invitation and prints it as a link and a
    /// QR code.
    ///
    /// # Errors
    /// Fails if the terminal closes or `runuser` cannot be started.
    pub fn invite(&mut self) -> anyhow::Result<Done> {
        if self.dry_run {
            self.prompter
                .say("Would create a single-use owner invitation.");
            return Ok(Done::Offered(Outcome::Shown));
        }
        if !self
            .prompter
            .confirm("Create a single-use owner invitation now?", true)?
        {
            self.prompter.say(&format!(
                "Create one later with:\n  {}",
                invite_command(self.plan).join(" ")
            ));
            return Ok(Done::Offered(Outcome::Declined));
        }
        let command = invite_command(self.plan);
        let args: Vec<&str> = command[1..].iter().map(String::as_str).collect();
        let ran = self.host.run(&command[0], &args)?;
        let link = ran.stdout.trim();
        if !ran.success || link.is_empty() {
            self.prompter.say(&format!(
                "Cannot create the invitation: {}",
                ran.stderr.trim()
            ));
            return Ok(Done::Offered(Outcome::Failed));
        }
        self.show_invitation(link);
        Ok(Done::Offered(Outcome::Applied))
    }

    fn show_invitation(&mut self, link: &str) {
        let code = qr::render(link, self.prompter.interactive()).unwrap_or_default();
        self.prompter.say(&format!(
            "\nYour owner invitation, valid for 7 days and for one person:\n\n  {link}\n\n{code}\n\n\
             Open it in the PartyCast app (https://github.com/frimbus-lab/partycast/releases), \
             or scan it with your phone to send it to yourself."
        ));
    }

    fn offer_change(&mut self, change: &Change) -> Done {
        Done::Offered(super::change::offer(
            change,
            self.host,
            self.prompter,
            self.dry_run,
        ))
    }
}

/// `invite create` as the service account, so that the database never gets
/// a file owned by root.
fn invite_command(plan: &super::plan::Plan) -> Vec<String> {
    let binary = plan.binary.to_string_lossy();
    [
        "runuser",
        "-u",
        hosting::USER,
        "--",
        &binary,
        "--config",
        hosting::CONFIG_FILE,
        "invite",
        "create",
        "--role",
        "owner",
    ]
    .iter()
    .map(|&word| word.to_owned())
    .collect()
}

/// The `origin` of a configuration file, if it has one.
fn origin(toml: &str) -> Option<String> {
    figment::Figment::from(Toml::string(toml))
        .extract_inner("origin")
        .ok()
}

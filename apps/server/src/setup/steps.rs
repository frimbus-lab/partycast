//! The steps that change the host. Each one looks at the host first and
//! offers only what is missing, so `setup` can run again safely.

use std::net::IpAddr;
use std::path::PathBuf;

use super::change::{Action, Change, Outcome, offer};
use super::files;
use super::plan::Plan;
use super::prompt::Prompter;
use crate::hosting::firewall::{self, Firewall, MediaPorts};
use crate::hosting::host::Host;
use crate::hosting::{self, dns, nat, network::Network};

/// What became of a step.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Done {
    /// A change, offered to the host.
    Offered(Outcome),
    /// Nothing to change.
    Unchanged,
    /// A check that changes nothing: whether it passed.
    Checked(bool),
}

/// What every step works with.
#[allow(missing_debug_implementations)]
pub struct Steps<'a> {
    pub plan: &'a Plan,
    pub host: &'a dyn Host,
    pub network: &'a dyn Network,
    pub prompter: &'a mut dyn Prompter,
    pub dry_run: bool,
    /// The public address, once the network step found it.
    pub public: Option<IpAddr>,
}

impl Steps<'_> {
    fn offer(&mut self, change: &Change) -> Done {
        Done::Offered(offer(change, self.host, self.prompter, self.dry_run))
    }

    /// The service account.
    pub fn user(&mut self) -> Done {
        if self
            .host
            .run("id", &["-u", hosting::USER])
            .is_ok_and(|ran| ran.success)
        {
            self.prompter
                .say(&format!("The {} account exists.", hosting::USER));
            return Done::Unchanged;
        }
        let actions = vec![Action::words(&format!(
            "useradd --system --user-group --home-dir {} --no-create-home \
             --shell /usr/sbin/nologin {}",
            hosting::DATA_DIR,
            hosting::USER
        ))];
        let summary = format!(
            "Creates the {} system account the server runs as; it cannot log in.",
            hosting::USER
        );
        self.offer(&Change::new(summary, actions))
    }

    /// The data directory, and the directory for the configuration.
    pub fn directories(&mut self) -> Done {
        let user = hosting::USER;
        let wanted = directories();
        let actions: Vec<Action> = wanted
            .iter()
            .filter(|(path, owner_mode, _)| self.owner_mode(path).as_deref() != Some(owner_mode))
            .map(|(path, _, flags)| Action::words(&format!("install -d -m {flags} {path}")))
            .collect();
        if actions.is_empty() {
            self.prompter
                .say("The data and configuration directories exist with the right owners.");
            return Done::Unchanged;
        }
        let summary = format!(
            "Creates {} (the server's data, readable by {user} alone, docs/spec/data.md) and \
             /etc/partycast (its configuration).",
            hosting::DATA_DIR,
        );
        self.offer(&Change::new(summary, actions))
    }

    fn unchanged(&mut self, text: &str) -> Done {
        self.prompter.say(text);
        Done::Unchanged
    }

    /// `user:group mode` of `path`, as `stat` prints them.
    fn owner_mode(&self, path: &str) -> Option<String> {
        self.host
            .run("stat", &["-c", "%U:%G %a", path])
            .ok()
            .filter(|ran| ran.success)
            .map(|ran| ran.stdout.trim().to_owned())
    }

    /// Whether the internet can reach this machine. Changes nothing.
    pub fn network(&mut self) -> Done {
        self.prompter
            .say("Asking public STUN servers how the internet sees this machine…");
        let reachability = self
            .network
            .observe()
            .map_or(nat::Reachability::Unknown, |seen| nat::classify(&seen));
        self.public = reachability.public();
        self.prompter.say(&reachability.explain());
        Done::Checked(reachability.is_reachable())
    }

    /// Whether the hostname leads here. Changes nothing.
    pub fn dns(&mut self) -> Done {
        let host = &self.plan.hostname;
        let resolved = self
            .network
            .resolve(host)
            .map_err(|error| format!("{error:#}"));
        let verdict = dns::judge(resolved, self.public);
        let (ok, text) = verdict.explain(host, self.public, !self.plan.serves_https());
        self.prompter.say(&text);
        if !ok && self.plan.serves_https() {
            self.prompter.say(
                "The server keeps trying to get its certificate, and succeeds once the name \
                 leads here; nothing else needs to change.",
            );
        }
        Done::Checked(ok)
    }

    /// Opens the ports the server needs in ufw or firewalld.
    pub fn firewall(&mut self) -> Done {
        let media = self.plan.voice.then(MediaPorts::default);
        let rules = firewall::required(self.plan.serves_https(), media);
        if rules.is_empty() {
            return self.unchanged("Behind a proxy without voice, the server needs no open ports.");
        }
        let detected = firewall::detect(self.host);
        let missing = self.missing_rules(detected, &rules);
        let commands = firewall::commands(detected, &missing);
        if commands.is_empty() {
            let state = if detected == Firewall::Unmanaged {
                "No ufw or firewalld runs here."
            } else {
                "The firewall already allows them."
            };
            return self.unchanged(&format!("{state} {}", provider_note(&rules)));
        }
        let mut summary = String::from("Allows the server's ports in the firewall.");
        if matches!(detected, Firewall::Ufw { active: false }) {
            summary.push_str(
                " ufw is inactive, so nothing is filtered yet; the rules apply when you enable \
                 it, after allowing SSH.",
            );
        }
        let actions: Vec<Action> = commands.into_iter().map(Action::Run).collect();
        let outcome = self.offer(&Change::new(summary, actions));
        self.prompter.say(&provider_note(&rules));
        outcome
    }

    fn missing_rules(&self, detected: Firewall, rules: &[firewall::Rule]) -> Vec<firewall::Rule> {
        let listing = match detected {
            Firewall::Ufw { active: true } => self.host.run("ufw", &["status"]),
            Firewall::Firewalld => self.host.run("firewall-cmd", &["--list-ports"]),
            _ => return rules.to_vec(),
        };
        listing.map_or_else(
            |_| rules.to_vec(),
            |ran| firewall::missing(detected, &ran.stdout, rules),
        )
    }

    /// A backup passphrase, which turns on daily backups.
    ///
    /// # Errors
    /// Fails if the system has no randomness.
    pub fn backups(&mut self) -> anyhow::Result<Done> {
        let path = PathBuf::from(hosting::PASSPHRASE_FILE);
        if !self.plan.backups || self.host.read(&path).is_some() {
            if self.plan.backups {
                self.prompter.say(&format!(
                    "Keeping the backup passphrase in {}.",
                    path.display()
                ));
            }
            return Ok(Done::Unchanged);
        }
        let passphrase = zeroize::Zeroizing::new(files::passphrase()?);
        let done = self.offer(&passphrase_change(&path, &passphrase));
        if done == Done::Offered(Outcome::Applied) {
            self.say_passphrase(&passphrase, &path);
        }
        Ok(done)
    }

    fn say_passphrase(&mut self, passphrase: &str, path: &std::path::Path) {
        let keep = "Keep it in a password manager too: without it no backup can be restored.";
        if self.prompter.interactive() {
            self.prompter.say(&format!(
                "Backup passphrase, shown once: {passphrase}\n{keep}"
            ));
        } else {
            self.prompter
                .say(&format!("The passphrase is in {}. {keep}", path.display()));
        }
    }
}

/// Writes `passphrase` to `path`, readable by root and the service.
fn passphrase_change(path: &std::path::Path, passphrase: &str) -> Change {
    let actions = vec![Action::Write {
        path: path.to_owned(),
        contents: format!("{passphrase}\n"),
        mode: 0o640,
        owner: Some(format!("root:{}", hosting::USER)),
        secret: true,
    }];
    let summary = "Generates a backup passphrase. Backups are encrypted with it; the server \
                   then backs up daily, keeps seven, and backs up before every database \
                   migration, which `rollback` needs."
        .to_owned();
    let manual = format!(
        "Put a long passphrase in {} (mode 0640, owner root:{}), one line.",
        path.display(),
        hosting::USER
    );
    Change {
        summary,
        actions,
        manual,
    }
}

/// The rules, for the provider's firewall, which this machine cannot see.
fn provider_note(rules: &[firewall::Rule]) -> String {
    let list: Vec<String> = rules
        .iter()
        .map(|rule| format!("  {rule}  {}", rule.purpose))
        .collect();
    format!(
        "Also allow these in your provider's firewall (security group), if it has one:\n{}",
        list.join("\n")
    )
}

/// Each directory, the owner and mode `stat` shows when it is right, and
/// the `install` flags that make it so.
fn directories() -> [(&'static str, String, String); 2] {
    let user = hosting::USER;
    [
        (
            hosting::DATA_DIR,
            format!("{user}:{user} 700"),
            format!("0700 -o {user} -g {user}"),
        ),
        (
            "/etc/partycast",
            format!("root:{user} 750"),
            format!("0750 -o root -g {user}"),
        ),
    ]
}

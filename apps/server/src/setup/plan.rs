//! What `setup` will set up: the host's answers, from a terminal, an
//! answers file or flags, checked before anything changes.

use std::path::{Path, PathBuf};

use anyhow::{Context, bail, ensure};
use figment::providers::Format;
use partycast_identity::Origin;
use serde::Deserialize;

use super::prompt::Prompter;
use crate::hosting;

/// The answers file (`--answers`), for unattended runs. Every key is
/// optional; flags override it, and what neither gives is asked or
/// defaulted.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Answers {
    /// The name members reach the server at, such as `chat.example.com`.
    pub hostname: Option<String>,
    /// The community's name.
    pub server_name: Option<String>,
    /// `acme`: the server's own HTTPS with a Let's Encrypt certificate.
    /// `proxy`: behind a reverse proxy that terminates TLS.
    pub tls: Option<String>,
    /// A contact address for Let's Encrypt, with `tls = "acme"`.
    pub acme_email: Option<String>,
    /// With `tls = "proxy"`: `local` (a proxy on this machine) or
    /// `cloudflare` (Cloudflare in front of a proxy on this machine).
    pub proxy: Option<String>,
    /// Voice, cameras and screen sharing, with a managed LiveKit.
    pub voice: Option<bool>,
    /// Generate a backup passphrase, which turns on daily backups.
    pub backups: Option<bool>,
}

impl Answers {
    /// Reads an answers file.
    ///
    /// # Errors
    /// Fails if the file cannot be read or has unknown keys.
    pub fn read(path: &Path) -> anyhow::Result<Self> {
        let text = std::fs::read_to_string(path)
            .with_context(|| format!("cannot read {}", path.display()))?;
        figment::Figment::from(figment::providers::Toml::string(&text))
            .extract()
            .with_context(|| format!("{} is not a valid answers file", path.display()))
    }

    /// `self`, with what `flags` gives replacing it.
    #[must_use]
    pub fn overridden_by(self, flags: Self) -> Self {
        Self {
            hostname: flags.hostname.or(self.hostname),
            server_name: flags.server_name.or(self.server_name),
            tls: flags.tls.or(self.tls),
            acme_email: flags.acme_email.or(self.acme_email),
            proxy: flags.proxy.or(self.proxy),
            voice: flags.voice.or(self.voice),
            backups: flags.backups.or(self.backups),
        }
    }
}

/// How HTTPS reaches the server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Tls {
    /// The server's own listener on 443, with a Let's Encrypt certificate.
    Acme { email: Option<String> },
    /// A reverse proxy on this machine forwards to 127.0.0.1:8480;
    /// `cloudflare` when Cloudflare's proxy sits in front of it.
    Proxy { cloudflare: bool },
}

/// Everything `setup` needs to know.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub hostname: String,
    pub server_name: String,
    pub tls: Tls,
    pub voice: bool,
    pub backups: bool,
    /// This executable, which the service runs.
    pub binary: PathBuf,
    pub livekit: PathBuf,
}

impl Plan {
    pub fn origin(&self) -> String {
        format!("https://{}", self.hostname)
    }

    pub fn serves_https(&self) -> bool {
        matches!(self.tls, Tls::Acme { .. })
    }
}

/// Completes `answers` by asking, and checks them. `livekit_found` sets
/// whether voice is offered by default.
///
/// # Errors
/// Fails if an answer is invalid, or missing when nobody can be asked.
pub fn resolve(
    answers: &Answers,
    prompter: &mut dyn Prompter,
    binary: PathBuf,
    livekit_found: bool,
) -> anyhow::Result<Plan> {
    let hostname = hostname(answers, prompter)?;
    let server_name = match &answers.server_name {
        Some(name) => name.clone(),
        None => prompter.ask("Community name, shown to people joining", None)?,
    };
    ensure!(
        !server_name.trim().is_empty(),
        "the community name is empty"
    );
    let tls = tls(answers, prompter)?;
    let (voice, backups) = media_and_backups(answers, prompter, livekit_found)?;
    let livekit = PathBuf::from(hosting::LIVEKIT_BINARY);
    Ok(Plan {
        hostname,
        server_name,
        tls,
        voice,
        backups,
        binary,
        livekit,
    })
}

fn media_and_backups(
    answers: &Answers,
    prompter: &mut dyn Prompter,
    livekit_found: bool,
) -> anyhow::Result<(bool, bool)> {
    let voice = match answers.voice {
        Some(voice) => voice,
        None if livekit_found => {
            prompter.confirm("Turn on voice, cameras and screen sharing?", true)?
        }
        None => false,
    };
    ensure!(
        !voice || livekit_found,
        "voice needs livekit-server at {}; install.sh installs it",
        hosting::LIVEKIT_BINARY
    );
    let backups = match answers.backups {
        Some(backups) => backups,
        None => prompter.confirm("Generate a backup passphrase and back up daily?", true)?,
    };
    Ok((voice, backups))
}

fn hostname(answers: &Answers, prompter: &mut dyn Prompter) -> anyhow::Result<String> {
    let hostname = match &answers.hostname {
        Some(hostname) => hostname.clone(),
        None => prompter.ask("Hostname members will use, such as chat.example.com", None)?,
    };
    let hostname = hostname.trim().trim_end_matches('.').to_ascii_lowercase();
    let origin: Result<Origin, _> = format!("https://{hostname}").parse();
    let valid =
        origin.as_ref().ok().and_then(crate::tls::host).as_deref() == Some(hostname.as_str());
    ensure!(
        valid,
        "`{hostname}` is not a domain name like chat.example.com (no scheme, port or path)"
    );
    Ok(hostname)
}

fn tls(answers: &Answers, prompter: &mut dyn Prompter) -> anyhow::Result<Tls> {
    let mode = if let Some(mode) = &answers.tls {
        mode.clone()
    } else {
        prompter.say(
            "HTTPS: `acme` lets the server get its own Let's Encrypt certificate on port 443 \
             (the usual choice on a fresh VPS). `proxy` is for a machine where a reverse \
             proxy such as Caddy, nginx or Traefik already owns port 443.",
        );
        prompter.ask("HTTPS mode (acme or proxy)", Some("acme"))?
    };
    match mode.as_str() {
        "acme" => acme(answers, prompter),
        "proxy" => proxy(answers, prompter),
        other => bail!("tls must be `acme` or `proxy`, not `{other}`"),
    }
}

fn acme(answers: &Answers, prompter: &mut dyn Prompter) -> anyhow::Result<Tls> {
    let email = match &answers.acme_email {
        Some(email) => email.clone(),
        None => prompter.ask(
            "Email for Let's Encrypt notices (optional, - for none)",
            Some("-"),
        )?,
    };
    let email = (!email.is_empty() && email != "-").then_some(email);
    Ok(Tls::Acme { email })
}

fn proxy(answers: &Answers, prompter: &mut dyn Prompter) -> anyhow::Result<Tls> {
    let proxy = match &answers.proxy {
        Some(proxy) => proxy.clone(),
        None => prompter.ask(
            "Who connects to the proxy: local or cloudflare",
            Some("local"),
        )?,
    };
    match proxy.as_str() {
        "local" => Ok(Tls::Proxy { cloudflare: false }),
        "cloudflare" => Ok(Tls::Proxy { cloudflare: true }),
        other => bail!("proxy must be `local` or `cloudflare`, not `{other}`"),
    }
}

#[cfg(test)]
mod tests;

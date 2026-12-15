//! `partycast-media-probe`: measures whether a Rust client on the LiveKit Rust
//! SDK can share and watch screens, and hold voice, as well as the Electron
//! client, on real computers (ADR 0039, phase R0 of
//! `docs/research/rust-client-plan.md`). `README.md` beside this crate is the
//! runbook.
//!
//! Without the `sdk` feature only `measure` is built in, and the code only the
//! other commands use is unused.
#![cfg_attr(not(feature = "sdk"), allow(dead_code))]

mod cli;
mod measure;
mod meters;
mod pattern;
mod record;
mod run;
mod summary;
mod system;
mod ticker;
mod utc;

#[cfg(feature = "sdk")]
mod join;
#[cfg(feature = "sdk")]
mod logger;
#[cfg(feature = "sdk")]
mod share;
#[cfg(feature = "sdk")]
mod voice;
#[cfg(feature = "sdk")]
mod watch;

use std::path::PathBuf;
use std::process::ExitCode;

use clap::Parser;
use partycast_client_media::settings::SettingsError;
use partycast_client_media::token::TokenError;

use crate::cli::{Cli, Command};
use crate::run::Report;

/// Why a run failed. Messages never carry a token.
#[derive(Debug, thiserror::Error)]
pub enum ProbeError {
    #[error(transparent)]
    Settings(#[from] SettingsError),
    #[error("{}: {source}", path.display())]
    TokenFile {
        path: PathBuf,
        source: std::io::Error,
    },
    #[error(transparent)]
    Token(#[from] TokenError),
    #[error("system information: {0}")]
    System(String),
    #[cfg(feature = "sdk")]
    #[error(transparent)]
    Media(#[from] partycast_client_media::MediaError),
    #[error("this probe was built without the LiveKit SDK; only `measure` works")]
    NoSdk,
    #[error("writing the report: {0}")]
    Report(std::io::Error),
    #[error("no video frame was decoded")]
    NoFrames,
}

/// What a command leaves: its report, and whether the run met what it was
/// asked to check.
#[derive(Debug)]
pub struct Outcome {
    pub report: Report,
    pub failure: Option<ProbeError>,
}

impl From<Report> for Outcome {
    fn from(report: Report) -> Self {
        Self {
            report,
            failure: None,
        }
    }
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    #[cfg(feature = "sdk")]
    logger::install(cli.verbose);
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => return fail(&ProbeError::System(error.to_string())),
    };
    match runtime.block_on(run(cli.command)) {
        Ok(outcome) => finish(&outcome),
        Err(error) => fail(&error),
    }
}

async fn run(command: Command) -> Result<Outcome, ProbeError> {
    match command {
        Command::Measure(args) => Ok(measure::run(args).await?.into()),
        #[cfg(feature = "sdk")]
        Command::Share(args) => Ok(share::run(args).await?.into()),
        #[cfg(feature = "sdk")]
        Command::Watch(args) => watch::run(args).await,
        #[cfg(feature = "sdk")]
        Command::Voice(args) => voice::run(args).await,
        #[cfg(not(feature = "sdk"))]
        Command::Share(_) | Command::Watch(_) | Command::Voice(_) => Err(ProbeError::NoSdk),
    }
}

/// Writes the report; the run fails if it cannot, or if its check failed.
fn finish(outcome: &Outcome) -> ExitCode {
    if let Err(error) = outcome.report.publish() {
        return fail(&ProbeError::Report(error));
    }
    match &outcome.failure {
        Some(error) => fail(error),
        None => ExitCode::SUCCESS,
    }
}

fn fail(error: &ProbeError) -> ExitCode {
    eprintln!("partycast-media-probe: {error}");
    ExitCode::FAILURE
}

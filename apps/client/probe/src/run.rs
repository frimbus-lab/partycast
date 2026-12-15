//! A run of one command: its settings, the samples recorded each second, and
//! the report written at the end.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use partycast_client_media::versions;
use serde::Serialize;
use serde_json::Value;

use crate::record::{Recorder, Sample, StreamReport, human_summary, write_report};
use crate::system::{SystemInfo, describe};
use crate::utc::Utc;

/// The report file's contents.
#[derive(Debug, Serialize)]
pub struct Report {
    pub probe_version: &'static str,
    pub command: &'static str,
    pub started_at: String,
    pub seconds_requested: u32,
    pub seconds_recorded: u32,
    pub system: SystemInfo,
    pub media_stack: MediaStack,
    pub settings: Value,
    pub streams: BTreeMap<String, StreamReport>,
    /// What the run could not do or measure, in words.
    pub notes: Vec<String>,
    #[serde(skip)]
    started: Utc,
}

/// The media libraries this build links, if it links them.
#[derive(Debug, Serialize)]
pub struct MediaStack {
    pub sdk_linked: bool,
    pub livekit: &'static str,
    pub libwebrtc: &'static str,
    pub webrtc_sys: &'static str,
    pub webrtc_build: &'static str,
}

/// A command while it runs.
#[derive(Debug)]
pub struct Run {
    command: &'static str,
    started: Utc,
    seconds: u32,
    settings: Value,
    recorder: Recorder,
    notes: Vec<String>,
}

impl Run {
    /// Starts the run of `command` for `seconds`, with `settings` as given.
    pub fn start(command: &'static str, seconds: u32, settings: &impl Serialize) -> Self {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| since.as_secs());
        Self {
            command,
            started: Utc::from_unix(now),
            seconds,
            settings: serde_json::to_value(settings).unwrap_or(Value::Null),
            recorder: Recorder::default(),
            notes: Vec::new(),
        }
    }

    /// Adds a note to the report, and says it on stderr now.
    pub fn note(&mut self, note: String) {
        eprintln!("note: {note}");
        self.notes.push(note);
    }

    /// Records one second's samples and prints them as a line of JSON.
    pub fn record(&mut self, second: u32, samples: BTreeMap<String, Sample>) {
        println!("{}", self.recorder.record(second, samples));
    }

    /// Ends the run.
    pub fn finish(self) -> Report {
        Report {
            probe_version: env!("CARGO_PKG_VERSION"),
            command: self.command,
            started_at: self.started.rfc3339(),
            seconds_requested: self.seconds,
            seconds_recorded: self.recorder.seconds(),
            system: describe(),
            media_stack: MediaStack {
                sdk_linked: cfg!(feature = "sdk"),
                livekit: versions::LIVEKIT,
                libwebrtc: versions::LIBWEBRTC,
                webrtc_sys: versions::WEBRTC_SYS,
                webrtc_build: versions::WEBRTC_BUILD,
            },
            settings: self.settings,
            streams: self.recorder.into_streams(),
            notes: self.notes,
            started: self.started,
        }
    }
}

impl Report {
    /// Writes the report into the current directory and prints its summary on
    /// stderr.
    ///
    /// # Errors
    /// When the file cannot be written.
    pub fn publish(&self) -> std::io::Result<PathBuf> {
        let path = write_report(&std::env::current_dir()?, self.command, self.started, self)?;
        eprint!("{}", human_summary(&self.streams));
        for note in &self.notes {
            eprintln!("note: {note}");
        }
        eprintln!("report: {}", path.display());
        Ok(path)
    }
}

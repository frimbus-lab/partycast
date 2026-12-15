//! The command line. Tokens are never taken on it: a command line is visible
//! to other users of the computer and kept in shell history.

use std::path::PathBuf;

use clap::{Args, Parser, Subcommand, ValueEnum};
use partycast_client_media::settings::{
    EncoderPreference, SettingsError, ShareSettings, Size, VideoCodec,
};
use partycast_client_media::token::{AccessToken, DEV_API_KEY, DEV_API_SECRET, Grant};
use serde::Serialize;

use crate::ProbeError;

/// Measures screen sharing, watching and voice on the LiveKit Rust SDK, and the
/// load of other processes, for comparing a Rust client with the Electron one.
/// Each command prints a line of JSON a second and writes a report file in the
/// current directory.
#[derive(Debug, Parser)]
#[command(name = "partycast-media-probe", version)]
pub struct Cli {
    #[command(subcommand)]
    pub command: Command,
    /// Print the SDK's informational messages too, not only its warnings.
    #[arg(long, global = true)]
    pub verbose: bool,
}

#[derive(Debug, Subcommand)]
pub enum Command {
    /// Publish one screen share and measure capture and encoding.
    Share(ShareArgs),
    /// Subscribe to the room's video and measure decoding.
    Watch(WatchArgs),
    /// Publish the microphone and play the room's audio.
    Voice(VoiceArgs),
    /// Measure the processor and memory use of processes by name.
    Measure(MeasureArgs),
}

/// Where to connect.
#[derive(Debug, Clone, Args, Serialize)]
pub struct Connection {
    /// The LiveKit server.
    #[arg(long, default_value = "ws://127.0.0.1:7880")]
    pub url: String,
    /// The room to join.
    #[arg(long, default_value = "probe")]
    pub room: String,
    /// Who to join as [default: the command, this computer's name and the process number].
    #[arg(long)]
    pub identity: Option<String>,
    /// A file holding a LiveKit access token. Without it the probe signs one
    /// with the development key of `livekit-server --dev`.
    #[arg(long)]
    pub token_file: Option<PathBuf>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// The primary screen, through the SDK's desktop capturer.
    Screen,
    /// A moving test picture of the requested size, made by the probe.
    Pattern,
}

#[derive(Debug, Clone, Args, Serialize)]
pub struct ShareArgs {
    #[command(flatten)]
    pub connection: Connection,
    /// How long to run, in seconds.
    #[arg(long, default_value_t = 60, value_parser = clap::value_parser!(u32).range(1..=86_400))]
    pub seconds: u32,
    #[arg(long, value_enum, default_value_t = Source::Screen)]
    pub source: Source,
    /// The width of the box the picture is fitted in.
    #[arg(long, default_value_t = 1920)]
    pub width: u32,
    /// The height of the box the picture is fitted in.
    #[arg(long, default_value_t = 1080)]
    pub height: u32,
    #[arg(long, default_value_t = 60)]
    pub fps: u32,
    /// The highest bitrate, in bits per second: 8000000, 12000000 and 20000000 are the presets.
    #[arg(long, default_value_t = 12_000_000)]
    pub bitrate: u64,
    /// h264, vp8, vp9 or av1.
    #[arg(long, default_value_t = VideoCodec::H264)]
    pub codec: VideoCodec,
    /// auto, software or hardware: which encoder the SDK should prefer.
    #[arg(long, default_value_t = EncoderPreference::Auto)]
    pub encoder: EncoderPreference,
}

#[derive(Debug, Clone, Args, Serialize)]
pub struct WatchArgs {
    #[command(flatten)]
    pub connection: Connection,
    #[arg(long, default_value_t = 60, value_parser = clap::value_parser!(u32).range(1..=86_400))]
    pub seconds: u32,
    /// The most video streams to watch at once.
    #[arg(long, default_value_t = 4, value_parser = clap::value_parser!(u8).range(1..=16))]
    pub max: u8,
    /// Fail unless at least one frame was decoded, for automated runs.
    #[arg(long)]
    pub require_frames: bool,
}

#[derive(Debug, Clone, Args, Serialize)]
pub struct VoiceArgs {
    #[command(flatten)]
    pub connection: Connection,
    #[arg(long, default_value_t = 60, value_parser = clap::value_parser!(u32).range(1..=86_400))]
    pub seconds: u32,
}

#[derive(Debug, Clone, Args, Serialize)]
pub struct MeasureArgs {
    /// The executable's name, such as PartyCast; `.exe` and letter case do not matter.
    #[arg(long)]
    pub process: String,
    #[arg(long, default_value_t = 60, value_parser = clap::value_parser!(u32).range(1..=86_400))]
    pub seconds: u32,
}

impl ShareArgs {
    /// The share settings asked for, checked.
    ///
    /// # Errors
    /// The first setting out of range.
    pub fn settings(&self) -> Result<ShareSettings, SettingsError> {
        ShareSettings {
            size: Size {
                width: self.width,
                height: self.height,
            },
            fps: self.fps,
            max_bitrate: self.bitrate,
            codec: self.codec,
            encoder: self.encoder,
        }
        .validate()
    }
}

impl Connection {
    /// Who to join as: the identity asked for, or one made from `command`,
    /// `host` and `pid`, so probes on several computers do not replace each
    /// other in a room.
    pub fn identity(&self, command: &str, host: &str, pid: u32) -> String {
        self.identity.clone().unwrap_or_else(|| {
            let host: String = host
                .chars()
                .map(|c| {
                    if c.is_ascii_alphanumeric() {
                        c.to_ascii_lowercase()
                    } else {
                        '-'
                    }
                })
                .collect();
            format!("{command}-{host}-{pid}")
        })
    }

    /// The token to join with: the token file's, or one signed with the
    /// development key that admits `identity` to the room until `expires_at`.
    ///
    /// # Errors
    /// When the token file cannot be read or does not hold a token.
    pub fn token(&self, identity: &str, expires_at: u64) -> Result<AccessToken, ProbeError> {
        let Some(path) = &self.token_file else {
            let grant = Grant {
                room: &self.room,
                identity,
                expires_at,
            };
            return Ok(AccessToken::sign(grant, DEV_API_KEY, DEV_API_SECRET));
        };
        let contents = std::fs::read_to_string(path).map_err(|source| ProbeError::TokenFile {
            path: path.clone(),
            source,
        })?;
        Ok(AccessToken::from_file_contents(&contents)?)
    }
}

#[cfg(test)]
mod tests;

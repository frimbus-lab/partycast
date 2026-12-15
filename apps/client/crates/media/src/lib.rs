//! Voice, video and screen sharing for the `PartyCast` client, on the LiveKit Rust
//! SDK (ADR 0039). Nothing here names the UI framework.
//!
//! Without the `sdk` feature the crate holds what needs no SDK: the share
//! settings of the media policy (`docs/architecture.md`), the statistics as plain
//! structs with the arithmetic over them, and LiveKit access tokens. Those build
//! and test on any computer. The `sdk` feature adds what talks to LiveKit and
//! links libwebrtc: connecting to a room, publishing a share, subscribing, the
//! microphone, and reading the WebRTC statistics into the plain structs.

pub mod settings;
pub mod stats;
pub mod token;
pub mod versions;

#[cfg(feature = "sdk")]
pub mod capture;
#[cfg(feature = "sdk")]
mod error;
#[cfg(feature = "sdk")]
pub mod publish;
#[cfg(feature = "sdk")]
pub mod read_stats;
#[cfg(feature = "sdk")]
pub mod session;
#[cfg(feature = "sdk")]
pub mod subscribe;
#[cfg(feature = "sdk")]
pub mod voice;

#[cfg(feature = "sdk")]
pub use error::MediaError;

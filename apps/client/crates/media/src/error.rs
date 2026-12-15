//! What can go wrong in the media layer.

/// Why a media operation failed. Messages never carry a token.
#[derive(Debug, thiserror::Error)]
pub enum MediaError {
    /// Connecting, publishing or subscribing failed in the SDK.
    #[error("LiveKit: {0}")]
    Room(#[from] livekit::RoomError),
    /// The screen could not be captured.
    #[error("screen capture: {0}")]
    Capture(&'static str),
    /// The microphone or speakers could not be opened through the SDK's
    /// platform audio.
    #[error("platform audio: {0}")]
    Audio(String),
}

impl From<livekit::AudioError> for MediaError {
    fn from(error: livekit::AudioError) -> Self {
        Self::Audio(error.to_string())
    }
}

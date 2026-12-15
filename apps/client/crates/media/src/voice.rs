//! Voice through the SDK's platform audio: the default microphone, published
//! with WebRTC's echo cancellation, noise suppression and gain control, and
//! other members' audio played on the default output.
//!
//! On desktop systems the SDK always uses WebRTC's software audio processing
//! (`livekit/src/platform_audio/processing.rs` in the SDK); there is no hardware
//! processing to ask for.

use std::collections::BTreeMap;

use livekit::options::TrackPublishOptions;
use livekit::prelude::{
    AudioProcessingOptions, AudioProcessingType, LocalAudioTrack, LocalTrack, PlatformAudio,
    RemoteAudioTrack, RemoteTrack, RemoteTrackPublication, Room, RoomEvent, TrackKind, TrackSource,
};

use crate::MediaError;
use crate::read_stats;
use crate::stats::{AudioSource, InboundAudio, OutboundAudio};

/// Which audio processing the SDK reports as active.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Processing {
    pub echo_cancellation: &'static str,
    pub noise_suppression: &'static str,
    pub gain_control: &'static str,
}

/// The audio devices the system offers, by name.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Devices {
    pub microphones: Vec<String>,
    pub speakers: Vec<String>,
}

/// The microphone's statistics, read once.
#[derive(Debug, Clone, Default)]
pub struct MicrophoneStats {
    pub outbound: Option<OutboundAudio>,
    pub source: Option<AudioSource>,
}

/// Opens the platform's audio devices with all three kinds of processing on.
/// It must happen before joining a room, as the SDK's example does.
///
/// # Errors
/// [`MediaError::Audio`] when the system has no audio device or the SDK
/// cannot configure processing.
pub fn open() -> Result<PlatformAudio, MediaError> {
    let audio = PlatformAudio::new()?;
    audio.configure_audio_processing(AudioProcessingOptions {
        echo_cancellation: true,
        noise_suppression: true,
        auto_gain_control: true,
        prefer_hardware_processing: false,
    })?;
    Ok(audio)
}

/// What processing is active, as the SDK reports it.
pub fn processing(audio: &PlatformAudio) -> Processing {
    Processing {
        echo_cancellation: kind(audio.active_aec_type()),
        noise_suppression: kind(audio.active_ns_type()),
        gain_control: kind(audio.active_agc_type()),
    }
}

/// The names of the system's microphones and speakers.
pub fn devices(audio: &PlatformAudio) -> Devices {
    Devices {
        microphones: audio
            .recording_devices()
            .map(|device| device.name)
            .collect(),
        speakers: audio.playout_devices().map(|device| device.name).collect(),
    }
}

const fn kind(processing: AudioProcessingType) -> &'static str {
    match processing {
        AudioProcessingType::Hardware => "hardware",
        AudioProcessingType::Software => "software",
        AudioProcessingType::None => "none",
    }
}

/// Publishes the microphone `audio` opened.
///
/// # Errors
/// [`MediaError::Room`] when LiveKit refuses the track.
pub async fn publish_microphone(
    room: &Room,
    audio: &PlatformAudio,
) -> Result<LocalAudioTrack, MediaError> {
    let track = LocalAudioTrack::create_audio_track("microphone", audio.rtc_source());
    let options = TrackPublishOptions {
        source: TrackSource::Microphone,
        ..TrackPublishOptions::default()
    };
    room.local_participant()
        .publish_track(LocalTrack::Audio(track.clone()), options)
        .await?;
    Ok(track)
}

/// Reads the microphone's statistics.
///
/// # Errors
/// [`MediaError::Room`] when the track has no sender any more.
pub async fn microphone_stats(track: &LocalAudioTrack) -> Result<MicrophoneStats, MediaError> {
    let reports = track.get_stats().await?;
    Ok(MicrophoneStats {
        outbound: read_stats::outbound_audio(&reports),
        source: read_stats::audio_source(&reports),
    })
}

/// Other members' audio this member hears, by track id. Only audio is
/// subscribed, so a share in the same room costs nothing to decode here.
#[derive(Debug, Default)]
pub struct RemoteAudio {
    tracks: BTreeMap<String, RemoteAudioTrack>,
}

impl RemoteAudio {
    /// Subscribes to the audio already published in `room`.
    pub fn request_published(room: &Room) {
        for participant in room.remote_participants().into_values() {
            for publication in participant.track_publications().into_values() {
                request(&publication);
            }
        }
    }

    /// Follows the room: subscribes to new audio and keeps the subscribed.
    pub fn on_event(&mut self, event: &RoomEvent) {
        match event {
            RoomEvent::TrackPublished { publication, .. } => request(publication),
            RoomEvent::TrackSubscribed {
                track: RemoteTrack::Audio(track),
                ..
            } => {
                self.tracks.insert(track.sid().to_string(), track.clone());
            }
            RoomEvent::TrackUnsubscribed {
                track: RemoteTrack::Audio(track),
                ..
            } => {
                self.tracks.remove(track.sid().as_str());
            }
            _ => {}
        }
    }

    /// Reads the receiver's statistics of each stream heard.
    pub async fn stats(&self) -> BTreeMap<String, Option<InboundAudio>> {
        let mut all = BTreeMap::new();
        for (id, track) in &self.tracks {
            let reports = track.get_stats().await.unwrap_or_default();
            all.insert(id.clone(), read_stats::inbound_audio(&reports));
        }
        all
    }
}

fn request(publication: &RemoteTrackPublication) {
    if publication.kind() == TrackKind::Audio {
        publication.set_subscribed(true);
    }
}

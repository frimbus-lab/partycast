//! Publishing a screen share with the settings of the media policy.

use livekit::options::{
    DegradationPreference, TrackPublishOptions, VideoCodec as SdkCodec, VideoEncoderBackend,
    VideoEncoding,
};
use livekit::prelude::{LocalTrack, LocalVideoTrack, Room, TrackSource};
use livekit::webrtc::prelude::{I420Buffer, RtcVideoSource, VideoFrame, VideoResolution};
use livekit::webrtc::video_source::native::NativeVideoSource;

use crate::MediaError;
use crate::read_stats;
use crate::settings::{EncoderPreference, ShareSettings, VideoCodec};
use crate::stats::{OutboundVideo, VideoSource};

/// A published share: frames given to it are encoded and sent.
#[derive(Clone)]
pub struct Share {
    source: NativeVideoSource,
    track: LocalVideoTrack,
}

/// The sender's statistics of a share, read once.
#[derive(Debug, Clone, Default)]
pub struct ShareStats {
    pub outbound: Option<OutboundVideo>,
    pub source: Option<VideoSource>,
}

impl std::fmt::Debug for Share {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Share")
            .field("track", &self.track.sid())
            .finish_non_exhaustive()
    }
}

/// Publishes a screen-share track with `settings`.
///
/// # Errors
/// [`MediaError::Room`] when LiveKit refuses the track.
pub async fn publish_share(room: &Room, settings: &ShareSettings) -> Result<Share, MediaError> {
    let resolution = VideoResolution {
        width: settings.size.width,
        height: settings.size.height,
    };
    let source = NativeVideoSource::new(resolution, true);
    let track =
        LocalVideoTrack::create_video_track("screen", RtcVideoSource::Native(source.clone()));
    room.local_participant()
        .publish_track(LocalTrack::Video(track.clone()), share_options(settings))
        .await?;
    Ok(Share { source, track })
}

/// The media policy's share: one layer, at most the preset's bitrate at the
/// requested frame rate, keeping the frame rate when the encoder or the
/// connection cannot keep up (WebRTC's `maintain-framerate`; the SDK's doc
/// comments on the two `Maintain…` variants are swapped, but the value is passed
/// to WebRTC unchanged).
fn share_options(settings: &ShareSettings) -> TrackPublishOptions {
    TrackPublishOptions {
        source: TrackSource::Screenshare,
        video_codec: sdk_codec(settings.codec),
        simulcast: false,
        video_encoding: Some(VideoEncoding {
            max_bitrate: settings.max_bitrate,
            max_framerate: f64::from(settings.fps),
        }),
        degradation_preference: Some(DegradationPreference::MaintainFramerate),
        video_encoder: encoder_backend(settings.encoder),
        ..TrackPublishOptions::default()
    }
}

const fn sdk_codec(codec: VideoCodec) -> SdkCodec {
    match codec {
        VideoCodec::H264 => SdkCodec::H264,
        VideoCodec::Vp8 => SdkCodec::VP8,
        VideoCodec::Vp9 => SdkCodec::VP9,
        VideoCodec::Av1 => SdkCodec::AV1,
    }
}

const fn encoder_backend(encoder: EncoderPreference) -> VideoEncoderBackend {
    match encoder {
        EncoderPreference::Auto => VideoEncoderBackend::Auto,
        EncoderPreference::Software => VideoEncoderBackend::Software,
        EncoderPreference::Hardware => VideoEncoderBackend::Hardware,
    }
}

impl Share {
    /// The source frames are given to; clones share it.
    pub fn source(&self) -> NativeVideoSource {
        self.source.clone()
    }

    /// Gives one frame to the encoder. Returns whether the source took it.
    pub fn push(&self, frame: &VideoFrame<I420Buffer>) -> bool {
        self.source.capture_frame(frame)
    }

    /// Reads the sender's statistics.
    ///
    /// # Errors
    /// [`MediaError::Room`] when the track has no sender any more.
    pub async fn stats(&self) -> Result<ShareStats, MediaError> {
        let reports = self.track.get_stats().await?;
        Ok(ShareStats {
            outbound: read_stats::outbound_video(&reports),
            source: read_stats::video_source(&reports),
        })
    }
}

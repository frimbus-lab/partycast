//! Which media features a host turns on (`docs/spec/voice.md` §6). With
//! none, the server is chat only and needs no LiveKit.

use partycast_protocol::{MediaFeature, MediaSource};
use serde::Deserialize;

/// The `[media]` section: `PARTYCAST_MEDIA__VOICE`, `…__CAMERA` and
/// `…__SCREEN_SHARE` in the environment.
#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MediaConfig {
    /// Voice channels and microphones. Off by default: a server is chat
    /// only, and needs no LiveKit, until its host turns voice on.
    #[serde(default)]
    pub voice: bool,
    /// Cameras in voice channels. Defaults to `voice`.
    #[serde(default)]
    pub camera: Option<bool>,
    /// Screen sharing in voice channels. Defaults to `voice`.
    #[serde(default)]
    pub screen_share: Option<bool>,
}

impl MediaConfig {
    /// The features this section turns on.
    ///
    /// # Errors
    /// Cameras and screen shares happen in voice channels, so turning one on
    /// with voice off is refused rather than silently ignored.
    pub fn features(self) -> anyhow::Result<MediaFeatures> {
        let features = MediaFeatures {
            voice: self.voice,
            camera: self.camera.unwrap_or(self.voice),
            screen_share: self.screen_share.unwrap_or(self.voice),
        };
        anyhow::ensure!(
            features.voice || !(features.camera || features.screen_share),
            "media.camera and media.screen_share need media.voice: cameras and \
             screen shares happen in voice channels"
        );
        Ok(features)
    }
}

/// The media features a server offers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MediaFeatures {
    pub voice: bool,
    pub camera: bool,
    pub screen_share: bool,
}

impl MediaFeatures {
    /// Chat only: no LiveKit.
    pub const CHAT_ONLY: Self = Self {
        voice: false,
        camera: false,
        screen_share: false,
    };
    /// Every media feature.
    pub const ALL: Self = Self {
        voice: true,
        camera: true,
        screen_share: true,
    };

    /// The features, as discovery lists them.
    pub fn list(self) -> Vec<MediaFeature> {
        let flags = [
            (self.voice, MediaFeature::Voice),
            (self.camera, MediaFeature::Camera),
            (self.screen_share, MediaFeature::ScreenShare),
        ];
        flags
            .into_iter()
            .filter_map(|(on, feature)| on.then_some(feature))
            .collect()
    }

    /// Whether a member may publish `source` on this server at all.
    pub const fn allows(self, source: MediaSource) -> bool {
        match source {
            MediaSource::Microphone => self.voice,
            MediaSource::Camera => self.camera,
            MediaSource::ScreenShare | MediaSource::ScreenShareAudio => self.screen_share,
            MediaSource::Unknown => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    #[test]
    fn media_is_off_by_default_and_follows_voice() {
        let config = |voice, camera, screen_share| MediaConfig {
            voice,
            camera,
            screen_share,
        };
        assert_eq!(
            MediaConfig::default().features().unwrap(),
            MediaFeatures::CHAT_ONLY
        );
        assert_eq!(
            config(true, None, None).features().unwrap(),
            MediaFeatures::ALL
        );
        let voice_only = config(true, Some(false), Some(false)).features().unwrap();
        assert_eq!(voice_only.list(), [MediaFeature::Voice]);
        assert!(config(false, Some(true), None).features().is_err());
        assert!(config(false, None, Some(true)).features().is_err());
        assert_eq!(
            config(false, Some(false), None).features().unwrap(),
            MediaFeatures::CHAT_ONLY
        );
    }

    proptest! {
        #[test]
        fn sources_follow_their_feature(voice: bool, camera: bool, screen_share: bool) {
            let config = MediaConfig { voice, camera: Some(camera), screen_share: Some(screen_share) };
            let Ok(features) = config.features() else {
                prop_assert!(!voice && (camera || screen_share));
                return Ok(());
            };
            prop_assert_eq!(features.allows(MediaSource::Microphone), voice);
            prop_assert_eq!(features.allows(MediaSource::Camera), camera);
            prop_assert_eq!(features.allows(MediaSource::ScreenShare), screen_share);
            prop_assert_eq!(features.allows(MediaSource::ScreenShareAudio), screen_share);
            prop_assert!(!features.allows(MediaSource::Unknown));
            prop_assert_eq!(features.list().contains(&MediaFeature::Camera), camera);
        }
    }
}

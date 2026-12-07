//! Which media features a host turns on (`docs/spec/voice.md` §6). With
//! none, the server is chat only and needs no LiveKit.

use partycast_protocol::{MediaFeature, MediaSource};
use serde::Deserialize;

/// Guests who may watch one watch link at once, unless the host says.
pub const DEFAULT_WATCH_GUESTS: u32 = 10;
/// The most guests a host may allow on one watch link. Each guest is one more
/// copy of the stream the host's LiveKit sends: at 720p, up to 3 Mbit/s each,
/// so 50 guests are up to 150 Mbit/s of upload for one share, more than most
/// hosts this software is written for have to spare (ADR 0038).
pub const MAX_WATCH_GUESTS: u32 = 50;

/// The `[media]` section: `PARTYCAST_MEDIA__VOICE`, `…__CAMERA`,
/// `…__SCREEN_SHARE`, `…__WATCH_LINKS` and `…__WATCH_GUESTS` in the
/// environment.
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
    /// Watch links: members sharing a screen invite browser guests to watch
    /// it (ADR 0038). Off by default, since guests use the host's bandwidth.
    #[serde(default)]
    pub watch_links: bool,
    /// Guests who may watch one link at once: 1 to [`MAX_WATCH_GUESTS`],
    /// [`DEFAULT_WATCH_GUESTS`] when absent.
    #[serde(default)]
    pub watch_guests: Option<u32>,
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
            watch_links: self.watch_links,
        };
        anyhow::ensure!(
            features.voice || !(features.camera || features.screen_share),
            "media.camera and media.screen_share need media.voice: cameras and \
             screen shares happen in voice channels"
        );
        anyhow::ensure!(
            features.screen_share || !features.watch_links,
            "media.watch_links needs media.screen_share: guests watch a member's screen share"
        );
        self.checked_watch_guests()?;
        Ok(features)
    }

    /// Guests who may watch one watch link at once. [`MediaConfig::features`]
    /// has checked the setting.
    pub fn watch_guests(self) -> u32 {
        self.checked_watch_guests().unwrap_or(DEFAULT_WATCH_GUESTS)
    }

    fn checked_watch_guests(self) -> anyhow::Result<u32> {
        let guests = self.watch_guests.unwrap_or(DEFAULT_WATCH_GUESTS);
        anyhow::ensure!(
            (1..=MAX_WATCH_GUESTS).contains(&guests),
            "media.watch_guests is {guests}; it is 1 to {MAX_WATCH_GUESTS}"
        );
        Ok(guests)
    }
}

/// The media features a server offers.
#[expect(
    clippy::struct_excessive_bools,
    reason = "one switch per feature, as the configuration has them"
)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MediaFeatures {
    pub voice: bool,
    pub camera: bool,
    pub screen_share: bool,
    pub watch_links: bool,
}

impl MediaFeatures {
    /// Chat only: no LiveKit.
    pub const CHAT_ONLY: Self = Self {
        voice: false,
        camera: false,
        screen_share: false,
        watch_links: false,
    };
    /// Every media feature.
    pub const ALL: Self = Self {
        voice: true,
        camera: true,
        screen_share: true,
        watch_links: true,
    };

    /// The features, as discovery lists them.
    pub fn list(self) -> Vec<MediaFeature> {
        let flags = [
            (self.voice, MediaFeature::Voice),
            (self.camera, MediaFeature::Camera),
            (self.screen_share, MediaFeature::ScreenShare),
            (self.watch_links, MediaFeature::WatchLinks),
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
            ..MediaConfig::default()
        };
        assert_eq!(
            MediaConfig::default().features().unwrap(),
            MediaFeatures::CHAT_ONLY
        );
        let voice_on = config(true, None, None).features().unwrap();
        assert_eq!(
            voice_on,
            MediaFeatures {
                watch_links: false,
                ..MediaFeatures::ALL
            }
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
            let config = MediaConfig {
            voice, camera: Some(camera), screen_share: Some(screen_share), ..MediaConfig::default()
        };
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

        /// voice.md §6: watch links need screen sharing, and a cap within bounds.
        #[test]
        fn watch_links_need_screen_sharing_and_a_bounded_cap(
            screen_share: bool, watch_links: bool, guests in proptest::option::of(0..200_u32),
        ) {
            let config = MediaConfig {
                voice: true, screen_share: Some(screen_share), watch_links,
                watch_guests: guests, ..MediaConfig::default()
            };
            let cap_valid = guests.is_none_or(|guests| (1..=MAX_WATCH_GUESTS).contains(&guests));
            let valid = cap_valid && (screen_share || !watch_links);
            prop_assert_eq!(config.features().is_ok(), valid);
            if let Ok(features) = config.features() {
                prop_assert_eq!(features.list().contains(&MediaFeature::WatchLinks), watch_links);
                prop_assert_eq!(config.watch_guests(), guests.unwrap_or(DEFAULT_WATCH_GUESTS));
            }
        }
    }
}

//! What members may publish in voice: the sources their role and the
//! server's features allow, and data for those who may watch; and what
//! LiveKit says it lets a participant publish, to compare the two.

use std::collections::HashSet;

use partycast_protocol::{MediaSource, Role};

use crate::livekit::auth;
use crate::livekit::models::Permission as LiveKitPermission;
use crate::media::MediaFeatures;
use crate::permissions::{self, Permission};

/// What a member of `role` may publish in a voice channel (§2), of the
/// sources the server's `features` allow.
pub fn sources(role: Role, features: MediaFeatures) -> Vec<MediaSource> {
    let permitted = [
        (Permission::Speak, MediaSource::Microphone),
        (Permission::Video, MediaSource::Camera),
        (Permission::ShareScreen, MediaSource::ScreenShare),
        (Permission::ShareScreen, MediaSource::ScreenShareAudio),
    ];
    permitted
        .into_iter()
        .filter(|&(permission, source)| {
            permissions::allows(role, permission) && features.allows(source)
        })
        .map(|(_, source)| source)
        .collect()
}

/// Whether a member of `role` may send data messages in voice: those who
/// may watch tell the sharers they watch (ADR 0020).
pub const fn sends_data(role: Role) -> bool {
    permissions::allows(role, Permission::Watch)
}

/// What a member of `role` should be able to publish now: [`sources`],
/// without screen sharing unless `screen`.
pub(super) fn wanted_sources(
    role: Role,
    features: MediaFeatures,
    screen: bool,
) -> Vec<MediaSource> {
    (sources(role, features).into_iter())
        .filter(|&source| screen || !is_screen(source))
        .collect()
}

/// What a participant may publish: media sources, and data.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Granted {
    sources: HashSet<MediaSource>,
    data: bool,
}

/// What the server wants a member of `role` to be able to publish now:
/// [`wanted_sources`] and data if they may watch.
pub(super) fn wanted(role: Role, features: MediaFeatures, screen: bool) -> Granted {
    Granted {
        sources: wanted_sources(role, features, screen).into_iter().collect(),
        data: sends_data(role),
    }
}

/// What LiveKit lets a participant publish; `None` when it did not say.
pub(super) fn granted(permission: Option<&LiveKitPermission>) -> Option<Granted> {
    let permission = permission?;
    let all = [
        MediaSource::Microphone,
        MediaSource::Camera,
        MediaSource::ScreenShare,
        MediaSource::ScreenShareAudio,
    ];
    let listed = &permission.can_publish_sources;
    let allowed = |source: MediaSource| {
        let name = auth::source_name(source).unwrap_or_default();
        listed.is_empty() || listed.iter().any(|given| given.eq_ignore_ascii_case(name))
    };
    let sources = all
        .into_iter()
        .filter(|&source| permission.can_publish && allowed(source));
    Some(Granted {
        sources: sources.collect(),
        data: permission.can_publish_data,
    })
}

const fn is_screen(source: MediaSource) -> bool {
    matches!(
        source,
        MediaSource::ScreenShare | MediaSource::ScreenShareAudio
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn members_may_speak_use_cameras_and_share_screens() {
        let all = [
            MediaSource::Microphone,
            MediaSource::Camera,
            MediaSource::ScreenShare,
            MediaSource::ScreenShareAudio,
        ];
        for role in [Role::Owner, Role::Admin, Role::Moderator, Role::Member] {
            assert_eq!(sources(role, MediaFeatures::ALL), all, "{role:?}");
        }
        // New members publish nothing, data included (ADR 0024).
        assert_eq!(sources(Role::NewMember, MediaFeatures::ALL), []);
        assert!(!sends_data(Role::NewMember));
        assert!(sends_data(Role::Member));
        let voice_only = MediaFeatures {
            voice: true,
            camera: false,
            screen_share: false,
            watch_links: false,
        };
        assert_eq!(sources(Role::Owner, voice_only), [MediaSource::Microphone]);
    }

    #[test]
    fn grants_read_from_livekit_treat_an_empty_list_as_every_source() {
        let permission = |can_publish, sources: &[&str]| LiveKitPermission {
            can_subscribe: true,
            can_publish,
            can_publish_sources: sources.iter().map(|&name| name.to_owned()).collect(),
            can_publish_data: true,
            hidden: false,
        };
        let all = granted(Some(&permission(true, &[]))).unwrap();
        assert_eq!(all.sources.len(), 4);
        assert!(all.data);
        let microphone = granted(Some(&permission(true, &["MICROPHONE"]))).unwrap();
        assert_eq!(microphone.sources, HashSet::from([MediaSource::Microphone]));
        assert!(
            granted(Some(&permission(false, &[])))
                .unwrap()
                .sources
                .is_empty()
        );
        assert_eq!(granted(None), None);
        let without_screen = wanted_sources(Role::Member, MediaFeatures::ALL, false);
        assert_eq!(
            without_screen,
            [MediaSource::Microphone, MediaSource::Camera]
        );
    }
}

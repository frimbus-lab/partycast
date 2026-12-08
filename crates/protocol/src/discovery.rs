use serde::{Deserialize, Serialize};

/// `GET /.well-known/partycast`: everything a client needs before signing in.
///
/// Clients fetch this first, check `server.fingerprint` against the value pinned
/// from the invitation link, and pick the highest protocol version both support.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Discovery {
    pub protocol: ProtocolRange,
    pub server: ServerInfo,
    /// Present when the server offers voice; `media.features` lists what.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub media: Option<MediaInfo>,
    /// How new members may join. Empty means the server is not accepting anyone.
    pub access: Vec<AccessMode>,
    /// The identity features the server offers, such as devices. Absent
    /// from servers that predate them, which offer none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub identity: Option<IdentityInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct IdentityInfo {
    /// What the server offers beyond signing in with one key. Absent means
    /// none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub features: Option<Vec<IdentityFeature>>,
}

/// An identity feature a server offers (`docs/spec/discovery.md`, identity features).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum IdentityFeature {
    /// A member's keys are listed as devices, which the member and
    /// moderators may rename and revoke (`docs/spec/chat.md` §11).
    Devices,
    /// A member opens pairing slots that relay a new device's linking
    /// (`docs/spec/joining.md` §6).
    Pairing,
    /// A member's keys leave sealed messages for each other
    /// (`docs/spec/chat.md` §13).
    Inbox,
    /// Admins create recovery links, and members create device invitations
    /// (`docs/spec/joining.md` §5).
    RecoveryLinks,
    /// Members commit a recovery phrase and recover their membership with it
    /// (`docs/spec/chat.md` §14, `docs/spec/joining.md` §7).
    Recovery,
    /// A feature added by a newer server. Clients ignore it.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

/// Inclusive range of protocol major versions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "ts", ts(export))]
pub struct ProtocolRange {
    pub min: u16,
    pub max: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct ServerInfo {
    /// Community name shown to people joining.
    pub name: String,
    /// Server identity key, `ed25519:<base64url>`.
    pub key: String,
    /// `pc1-…` fingerprint of `key`; invitation links carry this for pinning.
    pub fingerprint: String,
    /// Server software version, for diagnostics only. Never gate features on it.
    pub software_version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub struct MediaInfo {
    /// LiveKit server URL for clients. Absent means this server's own origin,
    /// which proxies LiveKit signaling under `/rtc`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub livekit_url: Option<String>,
    /// The media features the server offers. Absent from servers that
    /// predate it, which offer none: clients show chat only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub features: Option<Vec<MediaFeature>>,
}

/// A media feature a host may turn on (`docs/spec/voice.md` §6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum MediaFeature {
    /// Voice channels and microphones.
    Voice,
    /// Cameras in voice channels.
    Camera,
    /// Screen sharing, with its audio, in voice channels.
    ScreenShare,
    /// Watch links: a member sharing a screen invites guests to watch it in
    /// a browser, without an account (voice.md §8).
    WatchLinks,
    /// A feature added by a newer server. Clients ignore it.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "arbitrary", derive(proptest_derive::Arbitrary))]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", ts(export))]
pub enum AccessMode {
    /// An invitation link or code is required.
    Invite,
    /// Anyone with the address may ask; an administrator approves.
    Request,
    /// A shared server password is required.
    Password,
    /// Anyone with the address may join.
    Open,
    /// A mode added by a newer server. Clients ignore it; servers never send it.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_is_omitted_when_absent_and_names_are_camel_case() {
        let discovery = Discovery {
            protocol: crate::PROTOCOL,
            server: ServerInfo {
                name: "Os Amigos".into(),
                key: "ed25519:key".into(),
                fingerprint: "pc1-fp".into(),
                software_version: "0.1.0".into(),
            },
            media: None,
            access: vec![AccessMode::Invite],
            identity: None,
        };
        let json = serde_json::to_value(&discovery).unwrap();
        assert!(json.get("media").is_none());
        assert_eq!(json["server"]["softwareVersion"], "0.1.0");
        assert_eq!(json["access"][0], "invite");
        assert!(json.get("identity").is_none());
    }

    #[test]
    fn identity_features_are_an_open_enum_and_may_be_absent() {
        let info: IdentityInfo =
            serde_json::from_str(r#"{ "features": ["devices", "pairing"] }"#).unwrap();
        let features = [IdentityFeature::Devices, IdentityFeature::Pairing];
        assert_eq!(info.features.as_deref(), Some(&features[..]));
        let none: IdentityInfo = serde_json::from_str("{}").unwrap();
        assert_eq!(none.features, None);
    }

    #[test]
    fn media_features_are_an_open_enum() {
        let features: Vec<MediaFeature> =
            serde_json::from_str(r#"["screenShare", "watchLinks", "hologram"]"#).unwrap();
        let expected = [
            MediaFeature::ScreenShare,
            MediaFeature::WatchLinks,
            MediaFeature::Unknown,
        ];
        assert_eq!(features, expected);
    }

    #[test]
    fn unknown_access_modes_do_not_fail_parsing() {
        let modes: Vec<AccessMode> = serde_json::from_str(r#"["invite", "passkey"]"#).unwrap();
        assert_eq!(modes, [AccessMode::Invite, AccessMode::Unknown]);
    }
}

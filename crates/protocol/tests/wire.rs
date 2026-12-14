//! Properties every wire type keeps across versions: values survive a JSON
//! round trip, fields added by newer peers are ignored, and enum values and
//! frame types added by newer peers parse as `Unknown`.

use std::fmt::Debug;

use partycast_protocol::{
    AccessMode, ApiError, Attachment, AttachmentLimits, AuditAction, AuditEntry, Ban, Challenge,
    ChallengeRequest, Channel, ChannelKind, ClientFrame, ClientStatus, CreateBan, CreateChannel,
    CreateDeviceInvitation, CreateInvitation, CreateRecoveryLink, CreateWatchToken,
    CreatedDeviceInvitation, CreatedInvitation, CreatedRecoveryLink, Cursor, Device, Discovery,
    EditMessage, EnrollRequest, EnrolledVia, ErrorCode, IdentityFeature, IdentityInfo,
    InboxMessage, Invitation, JoinRequest, MarkRead, MediaFeature, MediaInfo, MediaSource, Member,
    MemberPresence, Message, PairingEnd, PairingFrame, PairingSlotInfo, PasswordAccess,
    PendingRecovery, PostInboxMessage, PostedInboxMessage, PresenceStatus, ProtocolRange,
    PutRecoverySnapshot, Reaction, ReadState, RecoverRequest, RecoveredSession, Recovery,
    RecoveryAction, RecoveryLinkInfo, Role, SendMessage, ServerAccess, ServerFrame, ServerInfo,
    ServerProfile, ServerVersion, Session, SessionRequest, SetRecovery, SetServerPassword,
    UpdateChannel, UpdateDevice, UpdateMember, UpdateProfile, UpdateServerProfile, UploadedAvatar,
    VoiceState, VoiceToken, WatchLink, WatchRoomMetadata, WatchToken,
};
use proptest::prelude::*;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

/// Any JSON a newer peer might put in a field this build does not know.
fn json_value() -> impl Strategy<Value = Value> {
    let leaf = prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::from),
        any::<i64>().prop_map(Value::from),
        any::<String>().prop_map(Value::from),
    ];
    leaf.prop_recursive(3, 16, 4, |inner| {
        prop_oneof![
            prop::collection::vec(inner.clone(), 0..4).prop_map(Value::from),
            prop::collection::btree_map("[a-z]{1,8}", inner, 0..4)
                .prop_map(|map| Value::Object(map.into_iter().collect())),
        ]
    })
}

fn parse<T: DeserializeOwned>(json: Value) -> Result<T, TestCaseError> {
    serde_json::from_value(json).map_err(|error| TestCaseError::fail(error.to_string()))
}

/// `value` survives a round trip, also with a field from a newer peer.
fn round_trips<T>(value: &T, extra: Value) -> Result<(), TestCaseError>
where
    T: Serialize + DeserializeOwned + PartialEq + Debug,
{
    let text = serde_json::to_string(value).map_err(|e| TestCaseError::fail(e.to_string()))?;
    let mut json: Value =
        serde_json::from_str(&text).map_err(|e| TestCaseError::fail(e.to_string()))?;
    prop_assert_eq!(&parse::<T>(json.clone())?, value);
    if let Value::Object(fields) = &mut json {
        fields.insert("fieldFromTheFuture".into(), extra);
        prop_assert_eq!(&parse::<T>(json)?, value, "a new field must be ignored");
    }
    Ok(())
}

macro_rules! wire_types {
    ($($test:ident: $type:ty),* $(,)?) => {
        /// The types below, by name, for `every_exported_type_round_trips`.
        const ROUND_TRIPPED: &[&str] = &[$(stringify!($type)),*];

        proptest! {$(
            #[test]
            fn $test(value in any::<$type>(), extra in json_value()) {
                round_trips(&value, extra)?;
            }
        )*}
    };
}

wire_types! {
    access_mode: AccessMode,
    api_error: ApiError,
    attachment: Attachment,
    attachment_limits: AttachmentLimits,
    audit_action: AuditAction,
    audit_entry: AuditEntry,
    ban: Ban,
    challenge: Challenge,
    challenge_request: ChallengeRequest,
    channel: Channel,
    channel_kind: ChannelKind,
    client_frame: ClientFrame,
    client_status: ClientStatus,
    create_ban: CreateBan,
    create_channel: CreateChannel,
    create_device_invitation: CreateDeviceInvitation,
    create_invitation: CreateInvitation,
    create_recovery_link: CreateRecoveryLink,
    create_watch_token: CreateWatchToken,
    created_device_invitation: CreatedDeviceInvitation,
    created_invitation: CreatedInvitation,
    created_recovery_link: CreatedRecoveryLink,
    cursor: Cursor,
    device: Device,
    discovery: Discovery,
    edit_message: EditMessage,
    enroll_request: EnrollRequest,
    enrolled_via: EnrolledVia,
    error_code: ErrorCode,
    identity_feature: IdentityFeature,
    identity_info: IdentityInfo,
    inbox_message: InboxMessage,
    invitation: Invitation,
    join_request: JoinRequest,
    mark_read: MarkRead,
    media_feature: MediaFeature,
    media_info: MediaInfo,
    media_source: MediaSource,
    member: Member,
    member_presence: MemberPresence,
    message: Message,
    pairing_end: PairingEnd,
    pairing_frame: PairingFrame,
    pairing_slot_info: PairingSlotInfo,
    password_access: PasswordAccess,
    pending_recovery: PendingRecovery,
    post_inbox_message: PostInboxMessage,
    posted_inbox_message: PostedInboxMessage,
    presence_status: PresenceStatus,
    protocol_range: ProtocolRange,
    put_recovery_snapshot: PutRecoverySnapshot,
    reaction: Reaction,
    read_state: ReadState,
    recover_request: RecoverRequest,
    recovered_session: RecoveredSession,
    recovery: Recovery,
    recovery_action: RecoveryAction,
    recovery_link_info: RecoveryLinkInfo,
    role: Role,
    send_message: SendMessage,
    server_access: ServerAccess,
    server_frame: ServerFrame,
    server_info: ServerInfo,
    server_profile: ServerProfile,
    server_version: ServerVersion,
    session: Session,
    session_request: SessionRequest,
    set_recovery: SetRecovery,
    set_server_password: SetServerPassword,
    update_channel: UpdateChannel,
    update_device: UpdateDevice,
    update_member: UpdateMember,
    update_profile: UpdateProfile,
    update_server_profile: UpdateServerProfile,
    uploaded_avatar: UploadedAvatar,
    voice_state: VoiceState,
    voice_token: VoiceToken,
    watch_link: WatchLink,
    watch_room_metadata: WatchRoomMetadata,
    watch_token: WatchToken,
}

/// Types the protocol exports to clients that have no round trip here, each with its reason.
const NOT_ROUND_TRIPPED: &[&str] = &[
    // The parsed form of a message's text, which only ever leaves the parser: never read
    // back. `markdown_roundtrip.rs` and the vectors cover it.
    "MarkdownBlock",
    "MarkdownInline",
    "TimeStyle",
];

/// ADR 0009 promises that every wire type round-trips. The types clients get are the files
/// of `packages/protocol/src/generated`, so a type added there and forgotten above fails
/// here, by name.
#[test]
fn every_exported_type_round_trips() {
    let generated = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/protocol/src/generated"
    );
    let mut missing: Vec<String> = std::fs::read_dir(generated)
        .expect("the generated types are committed")
        .map(|entry| entry.expect("a readable directory").file_name())
        .filter_map(|name| name.to_str()?.strip_suffix(".ts").map(str::to_owned))
        .filter(|name| !ROUND_TRIPPED.contains(&name.as_str()))
        .filter(|name| !NOT_ROUND_TRIPPED.contains(&name.as_str()))
        .collect();
    missing.sort();
    assert_eq!(
        missing,
        Vec::<String>::new(),
        "add these to wire_types!, or to NOT_ROUND_TRIPPED with the reason"
    );
    assert!(ROUND_TRIPPED.len() > 70, "the list of types was read");
}

/// Any string parses: as the variant that writes exactly that string, or as
/// `unknown`.
fn open_enum<T>(unknown: &T, name: String) -> Result<(), TestCaseError>
where
    T: Serialize + DeserializeOwned + PartialEq + Debug,
{
    let parsed: T = parse(Value::from(name.clone()))?;
    let written = serde_json::to_value(&parsed).ok();
    prop_assert!(&parsed == unknown || written == Some(Value::from(name)));
    Ok(())
}

/// A known name of `T` or any other string.
fn enum_name<T: Arbitrary + Serialize>() -> impl Strategy<Value = String> {
    let known = any::<T>().prop_map(|value| match serde_json::to_value(value) {
        Ok(Value::String(name)) => name,
        _ => String::new(),
    });
    prop_oneof![known, "[a-zA-Z_]{0,24}", any::<String>()]
}

macro_rules! open_enums {
    ($($test:ident: $type:ty),* $(,)?) => {
        proptest! {$(
            #[test]
            fn $test(name in enum_name::<$type>()) {
                open_enum(&<$type>::Unknown, name)?;
            }
        )*}
    };
}

open_enums! {
    unknown_access_modes_parse: AccessMode,
    unknown_audit_actions_parse: AuditAction,
    unknown_channel_kinds_parse: ChannelKind,
    unknown_client_statuses_parse: ClientStatus,
    unknown_enrollment_ways_parse: EnrolledVia,
    unknown_error_codes_parse: ErrorCode,
    unknown_identity_features_parse: IdentityFeature,
    unknown_media_features_parse: MediaFeature,
    unknown_media_sources_parse: MediaSource,
    unknown_pairing_ends_parse: PairingEnd,
    unknown_presence_statuses_parse: PresenceStatus,
    unknown_recovery_actions_parse: RecoveryAction,
    unknown_roles_parse: Role,
}

/// `frame` as a newer peer's frame type: a known tag with a suffix no
/// tag has, keeping the fields and adding one.
fn renamed(frame: &impl Serialize, extra: Value) -> Value {
    let mut json = serde_json::to_value(frame).unwrap_or_default();
    if let Value::Object(fields) = &mut json {
        let tag = fields["type"].as_str().unwrap_or_default();
        fields.insert("type".into(), Value::from(format!("{tag}V2")));
        fields.insert("fieldFromTheFuture".into(), extra);
    }
    json
}

proptest! {
    #[test]
    fn unknown_server_frames_parse(frame in any::<ServerFrame>(), extra in json_value()) {
        prop_assert_eq!(parse::<ServerFrame>(renamed(&frame, extra))?, ServerFrame::Unknown);
    }

    #[test]
    fn unknown_client_frames_parse(frame in any::<ClientFrame>(), extra in json_value()) {
        prop_assert_eq!(parse::<ClientFrame>(renamed(&frame, extra))?, ClientFrame::Unknown);
    }

    #[test]
    fn unknown_pairing_frames_parse(frame in any::<PairingFrame>(), extra in json_value()) {
        prop_assert_eq!(parse::<PairingFrame>(renamed(&frame, extra))?, PairingFrame::Unknown);
    }
}

proptest! {
    /// Fields added within v1 are optional, so a message that is not silent
    /// looks exactly as it did before `silent` existed.
    #[test]
    fn silent_is_written_only_when_true(message in any::<Message>()) {
        let json = serde_json::to_value(&message).map_err(|e| TestCaseError::fail(e.to_string()))?;
        prop_assert_eq!(json.get("silent"), message.silent.then_some(&Value::Bool(true)));
    }
}

proptest! {
    /// `ready.voice` is new within v1: a server without voice leaves it
    /// out, and frames from servers that predate it still parse.
    #[test]
    fn ready_without_voice_omits_it(frame in any::<ServerFrame>()) {
        let json = serde_json::to_value(&frame).map_err(|e| TestCaseError::fail(e.to_string()))?;
        if let ServerFrame::Ready { voice: None, .. } = frame {
            prop_assert!(json.get("voice").is_none());
        }
    }
}

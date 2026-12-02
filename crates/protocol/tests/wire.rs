//! Properties every wire type keeps across versions: values survive a JSON
//! round trip, fields added by newer peers are ignored, and enum values and
//! frame types added by newer peers parse as `Unknown`.

use std::fmt::Debug;

use partycast_protocol::{
    AccessMode, ApiError, Attachment, AttachmentLimits, AuditAction, AuditEntry, Ban, Challenge,
    ChallengeRequest, Channel, ChannelKind, ClientFrame, ClientStatus, CreateBan, CreateChannel,
    CreateInvitation, CreatedInvitation, Cursor, Discovery, EditMessage, ErrorCode, Invitation,
    JoinRequest, MarkRead, MediaFeature, MediaInfo, MediaSource, Member, MemberPresence, Message,
    PresenceStatus, ProtocolRange, Reaction, ReadState, Role, SendMessage, ServerFrame, ServerInfo,
    ServerProfile, Session, SessionRequest, UpdateChannel, UpdateMember, UpdateServerProfile,
    VoiceState, VoiceToken,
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
    create_invitation: CreateInvitation,
    created_invitation: CreatedInvitation,
    cursor: Cursor,
    discovery: Discovery,
    edit_message: EditMessage,
    error_code: ErrorCode,
    invitation: Invitation,
    join_request: JoinRequest,
    mark_read: MarkRead,
    media_feature: MediaFeature,
    media_info: MediaInfo,
    media_source: MediaSource,
    member: Member,
    member_presence: MemberPresence,
    message: Message,
    presence_status: PresenceStatus,
    protocol_range: ProtocolRange,
    reaction: Reaction,
    read_state: ReadState,
    role: Role,
    send_message: SendMessage,
    server_frame: ServerFrame,
    server_info: ServerInfo,
    server_profile: ServerProfile,
    session: Session,
    session_request: SessionRequest,
    update_channel: UpdateChannel,
    update_member: UpdateMember,
    update_server_profile: UpdateServerProfile,
    voice_state: VoiceState,
    voice_token: VoiceToken,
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
    unknown_error_codes_parse: ErrorCode,
    unknown_media_features_parse: MediaFeature,
    unknown_media_sources_parse: MediaSource,
    unknown_presence_statuses_parse: PresenceStatus,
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

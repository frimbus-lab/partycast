//! PartyCast wire types.
//!
//! These structs are the single source of truth for the protocol. TypeScript
//! definitions in `packages/protocol/src/generated` are produced from them by
//! `mise run protocol:generate`; never edit the generated files by hand.
//!
//! Compatibility rule: within a protocol major version, changes are additive.
//! New optional fields and new enum variants are allowed; renaming, removing or
//! changing the meaning of a field requires a new major version.

mod access;
#[cfg(feature = "arbitrary")]
pub mod arbitrary;
mod attachments;
mod auth;
mod chat;
mod community;
mod devices;
mod discovery;
mod enrollment;
mod inbox;
pub mod markdown;
mod profile;
mod realtime;
mod recovery;
mod relay;
mod server;
mod version;
mod voice;
mod watch;

pub use access::{PasswordAccess, ServerAccess, SetServerPassword};
pub use attachments::{Attachment, AttachmentLimits};
pub use auth::{
    ApiError, Challenge, ChallengeRequest, ErrorCode, JoinRequest, Member, Role, Session,
    SessionRequest,
};
pub use chat::{
    Channel, ChannelKind, CreateChannel, EditMessage, MarkRead, Message, Reaction, ReadState,
    SendMessage, UpdateChannel,
};
pub use community::{
    AuditAction, AuditEntry, Ban, CreateBan, CreateInvitation, CreatedInvitation, Invitation,
    UpdateMember,
};
pub use devices::{Device, EnrolledVia, UpdateDevice};
pub use discovery::{
    AccessMode, Discovery, IdentityFeature, IdentityInfo, MediaFeature, MediaInfo, ProtocolRange,
    ServerInfo,
};
pub use enrollment::{
    CreateDeviceInvitation, CreateRecoveryLink, CreatedDeviceInvitation, CreatedRecoveryLink,
    EnrollRequest, RecoveryLinkInfo,
};
pub use inbox::{InboxMessage, PostInboxMessage, PostedInboxMessage};
pub use profile::{UpdateProfile, UploadedAvatar};
pub use realtime::{
    ClientFrame, ClientStatus, Cursor, MemberPresence, PresenceStatus, ServerFrame, close,
};
pub use recovery::{
    PendingRecovery, PutRecoverySnapshot, RecoverRequest, RecoveredSession, Recovery,
    RecoveryAction, SetRecovery,
};
pub use relay::{PairingEnd, PairingFrame, PairingSlotInfo, pairing_close};
pub use server::{ServerProfile, UpdateServerProfile};
pub use version::ServerVersion;
pub use voice::{MediaSource, VoiceState, VoiceToken};
pub use watch::{CreateWatchToken, WatchLink, WatchRoomMetadata, WatchToken};

/// The protocol major versions this build implements.
pub const PROTOCOL: ProtocolRange = ProtocolRange { min: 1, max: 1 };

/// Path of the discovery document, relative to the server origin.
pub const DISCOVERY_PATH: &str = "/.well-known/partycast";

/// Prefix of every protocol v1 endpoint, relative to the server origin.
pub const API_V1: &str = "/api/v1";

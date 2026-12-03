// Public entry point for PartyCast wire types.
//
// Everything under ./generated is produced from crates/protocol by
// `mise run protocol:generate`. Edit the Rust structs, never the generated files.

export type { AccessMode } from './generated/AccessMode';
export type { ApiError } from './generated/ApiError';
export type { Attachment } from './generated/Attachment';
export type { AttachmentLimits } from './generated/AttachmentLimits';
export type { AuditAction } from './generated/AuditAction';
export type { AuditEntry } from './generated/AuditEntry';
export type { Ban } from './generated/Ban';
export type { Challenge } from './generated/Challenge';
export type { ChallengeRequest } from './generated/ChallengeRequest';
export type { Channel } from './generated/Channel';
export type { ChannelKind } from './generated/ChannelKind';
export type { ClientFrame } from './generated/ClientFrame';
export type { ClientStatus } from './generated/ClientStatus';
export type { CreateBan } from './generated/CreateBan';
export type { CreateChannel } from './generated/CreateChannel';
export type { CreatedInvitation } from './generated/CreatedInvitation';
export type { CreateInvitation } from './generated/CreateInvitation';
export type { Cursor } from './generated/Cursor';
export type { Device } from './generated/Device';
export type { Discovery } from './generated/Discovery';
export type { EditMessage } from './generated/EditMessage';
export type { EnrolledVia } from './generated/EnrolledVia';
export type { ErrorCode } from './generated/ErrorCode';
export type { IdentityFeature } from './generated/IdentityFeature';
export type { IdentityInfo } from './generated/IdentityInfo';
export type { Invitation } from './generated/Invitation';
export type { JoinRequest } from './generated/JoinRequest';
export type { MarkdownBlock } from './generated/MarkdownBlock';
export type { MarkdownInline } from './generated/MarkdownInline';
export type { MarkRead } from './generated/MarkRead';
export type { MediaFeature } from './generated/MediaFeature';
export type { MediaInfo } from './generated/MediaInfo';
export type { MediaSource } from './generated/MediaSource';
export type { Member } from './generated/Member';
export type { MemberPresence } from './generated/MemberPresence';
export type { Message } from './generated/Message';
export type { PasswordAccess } from './generated/PasswordAccess';
export type { PresenceStatus } from './generated/PresenceStatus';
export type { ProtocolRange } from './generated/ProtocolRange';
export type { Reaction } from './generated/Reaction';
export type { ReadState } from './generated/ReadState';
export type { Role } from './generated/Role';
export type { SendMessage } from './generated/SendMessage';
export type { ServerAccess } from './generated/ServerAccess';
export type { ServerFrame } from './generated/ServerFrame';
export type { ServerInfo } from './generated/ServerInfo';
export type { ServerProfile } from './generated/ServerProfile';
export type { ServerVersion } from './generated/ServerVersion';
export type { Session } from './generated/Session';
export type { SessionRequest } from './generated/SessionRequest';
export type { SetServerPassword } from './generated/SetServerPassword';
export type { TimeStyle } from './generated/TimeStyle';
export type { UpdateChannel } from './generated/UpdateChannel';
export type { UpdateDevice } from './generated/UpdateDevice';
export type { UpdateMember } from './generated/UpdateMember';
export type { UpdateProfile } from './generated/UpdateProfile';
export type { UpdateServerProfile } from './generated/UpdateServerProfile';
export type { UploadedAvatar } from './generated/UploadedAvatar';
export type { VoiceState } from './generated/VoiceState';
export type { VoiceToken } from './generated/VoiceToken';

/** Path of the discovery document, relative to the server origin. Mirrors `DISCOVERY_PATH`. */
export const DISCOVERY_PATH = '/.well-known/partycast';

/** Prefix of every protocol v1 endpoint. Mirrors `API_V1`. */
export const API_V1 = '/api/v1';

/** WebSocket close codes of `/api/v1/realtime`. Mirrors `close` in the Rust crate. */
export const CLOSE = {
  unauthorized: 4001,
  lagging: 4002,
  protocol: 4003,
  tooManyConnections: 4004,
  kicked: 4005,
  banned: 4006,
  left: 4007,
  accessChanged: 4008,
  deviceRevoked: 4009,
} as const;

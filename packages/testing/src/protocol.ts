// The TypeScript type of every component schema, from @partycast/protocol (ts-rs).
// Strict factories return these types exactly; `Wire<T>` widens them to everything
// the OpenAPI document allows.

import type {
  AccessMode,
  ApiError,
  Attachment,
  AttachmentLimits,
  AuditAction,
  AuditEntry,
  Ban,
  Challenge,
  ChallengeRequest,
  Channel,
  ChannelKind,
  CreateBan,
  CreateChannel,
  CreateDeviceInvitation,
  CreatedDeviceInvitation,
  CreatedInvitation,
  CreatedRecoveryLink,
  CreateInvitation,
  CreateRecoveryLink,
  CreateWatchToken,
  Device,
  Discovery,
  EditMessage,
  EnrolledVia,
  EnrollRequest,
  ErrorCode,
  IdentityFeature,
  IdentityInfo,
  InboxMessage,
  Invitation,
  JoinRequest,
  MarkRead,
  MediaFeature,
  MediaInfo,
  MediaSource,
  Member,
  Message,
  PairingSlotInfo,
  PasswordAccess,
  PendingRecovery,
  PostedInboxMessage,
  PostInboxMessage,
  ProtocolRange,
  PutRecoverySnapshot,
  Reaction,
  ReadState,
  RecoveredSession,
  RecoverRequest,
  Recovery,
  RecoveryAction,
  RecoveryLinkInfo,
  Role,
  SendMessage,
  ServerAccess,
  ServerInfo,
  ServerProfile,
  ServerVersion,
  Session,
  SessionRequest,
  SetRecovery,
  SetServerPassword,
  UpdateChannel,
  UpdateDevice,
  UpdateMember,
  UpdateProfile,
  UpdateServerProfile,
  UploadedAvatar,
  VoiceToken,
  WatchLink,
  WatchToken,
} from '@partycast/protocol';

import type { SchemaName } from './schema';

/** Component schema name to its generated TypeScript type. */
export interface Protocol {
  AccessMode: AccessMode;
  ApiError: ApiError;
  Attachment: Attachment;
  AttachmentLimits: AttachmentLimits;
  AuditAction: AuditAction;
  AuditEntry: AuditEntry;
  Ban: Ban;
  Challenge: Challenge;
  ChallengeRequest: ChallengeRequest;
  Channel: Channel;
  ChannelKind: ChannelKind;
  CreateBan: CreateBan;
  CreateChannel: CreateChannel;
  CreatedDeviceInvitation: CreatedDeviceInvitation;
  CreateDeviceInvitation: CreateDeviceInvitation;
  CreatedInvitation: CreatedInvitation;
  CreatedRecoveryLink: CreatedRecoveryLink;
  CreateInvitation: CreateInvitation;
  CreateRecoveryLink: CreateRecoveryLink;
  CreateWatchToken: CreateWatchToken;
  Device: Device;
  Discovery: Discovery;
  EditMessage: EditMessage;
  EnrolledVia: EnrolledVia;
  EnrollRequest: EnrollRequest;
  ErrorCode: ErrorCode;
  IdentityFeature: IdentityFeature;
  IdentityInfo: IdentityInfo;
  InboxMessage: InboxMessage;
  Invitation: Invitation;
  JoinRequest: JoinRequest;
  MarkRead: MarkRead;
  MediaFeature: MediaFeature;
  MediaInfo: MediaInfo;
  MediaSource: MediaSource;
  Member: Member;
  Message: Message;
  PairingSlotInfo: PairingSlotInfo;
  PasswordAccess: PasswordAccess;
  PendingRecovery: PendingRecovery;
  PostedInboxMessage: PostedInboxMessage;
  PostInboxMessage: PostInboxMessage;
  ProtocolRange: ProtocolRange;
  PutRecoverySnapshot: PutRecoverySnapshot;
  Reaction: Reaction;
  ReadState: ReadState;
  RecoveredSession: RecoveredSession;
  RecoverRequest: RecoverRequest;
  Recovery: Recovery;
  RecoveryAction: RecoveryAction;
  RecoveryLinkInfo: RecoveryLinkInfo;
  Role: Role;
  SendMessage: SendMessage;
  ServerAccess: ServerAccess;
  ServerInfo: ServerInfo;
  ServerProfile: ServerProfile;
  ServerVersion: ServerVersion;
  Session: Session;
  SessionRequest: SessionRequest;
  SetRecovery: SetRecovery;
  SetServerPassword: SetServerPassword;
  UpdateChannel: UpdateChannel;
  UpdateDevice: UpdateDevice;
  UpdateMember: UpdateMember;
  UpdateProfile: UpdateProfile;
  UpdateServerProfile: UpdateServerProfile;
  UploadedAvatar: UploadedAvatar;
  VoiceToken: VoiceToken;
  WatchLink: WatchLink;
  WatchToken: WatchToken;
}

type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

/**
 * Fails to compile unless `Protocol` lists exactly the schemas of openapi.json: add or
 * remove an entry above when the server adds or removes a component.
 */
export type ProtocolMatchesSchemas = Assert<Equal<keyof Protocol, SchemaName>>;

/** Keys of `T` that may be absent. */
export type OptionalKeys<T> = {
  [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? K : never;
}[keyof T];

/**
 * Fields to fix in a generated value. `undefined` for an optional field makes it
 * absent; required fields only take values of their type.
 */
export type Overrides<T> = T extends object
  ? { [K in keyof T]?: K extends OptionalKeys<T> ? T[K] | undefined : T[K] }
  : never;

/** `string & {}` keeps a literal union's members visible in editors while allowing any string. */
type AnyString = string & Record<never, never>;

type Simplify<T> = { [K in keyof T]: T[K] };

type WireObject<T> = Simplify<
  { [K in Exclude<keyof T, OptionalKeys<T>>]: Wire<T[K]> } & {
    [K in OptionalKeys<T>]?: Wire<Exclude<T[K], undefined>> | null;
  }
>;

/**
 * Everything the wire format allows for `T`: string literal unions (open enums) also
 * take values a newer server may add, and optional fields may also be `null`.
 */
export type Wire<T> = T extends string
  ? string extends T
    ? string
    : T | AnyString
  : T extends readonly (infer U)[]
    ? Wire<U>[]
    : T extends object
      ? WireObject<T>
      : T;

/** `Wire` applied to every schema type. */
export type WireProtocol = { [N in SchemaName]: Wire<Protocol[N]> };

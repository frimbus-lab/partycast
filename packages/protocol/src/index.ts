// Public entry point for PartyCast wire types.
//
// Everything under ./generated is produced from crates/protocol by
// `mise run protocol:generate`. Edit the Rust structs, never the generated files.

export type { AccessMode } from './generated/AccessMode';
export type { ApiError } from './generated/ApiError';
export type { Challenge } from './generated/Challenge';
export type { ChallengeRequest } from './generated/ChallengeRequest';
export type { Discovery } from './generated/Discovery';
export type { ErrorCode } from './generated/ErrorCode';
export type { JoinRequest } from './generated/JoinRequest';
export type { MediaInfo } from './generated/MediaInfo';
export type { Member } from './generated/Member';
export type { ProtocolRange } from './generated/ProtocolRange';
export type { Role } from './generated/Role';
export type { ServerInfo } from './generated/ServerInfo';
export type { Session } from './generated/Session';
export type { SessionRequest } from './generated/SessionRequest';

/** Path of the discovery document, relative to the server origin. Mirrors `DISCOVERY_PATH`. */
export const DISCOVERY_PATH = '/.well-known/partycast';

/** Prefix of every protocol v1 endpoint. Mirrors `API_V1`. */
export const API_V1 = '/api/v1';

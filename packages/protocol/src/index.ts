// Public entry point for PartyCast wire types.
//
// Everything under ./generated is produced from crates/protocol by
// `mise run protocol:generate`. Edit the Rust structs, never the generated files.

export type { AccessMode } from './generated/AccessMode';
export type { Discovery } from './generated/Discovery';
export type { MediaInfo } from './generated/MediaInfo';
export type { ProtocolRange } from './generated/ProtocolRange';
export type { ServerInfo } from './generated/ServerInfo';

/** Path of the discovery document, relative to the server origin. Mirrors `DISCOVERY_PATH`. */
export const DISCOVERY_PATH = '/.well-known/partycast';

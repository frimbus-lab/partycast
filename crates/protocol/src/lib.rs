//! PartyCast wire types.
//!
//! These structs are the single source of truth for the protocol. TypeScript
//! definitions in `packages/protocol/src/generated` are produced from them by
//! `mise run protocol:generate`; never edit the generated files by hand.
//!
//! Compatibility rule: within a protocol major version, changes are additive.
//! New optional fields and new enum variants are allowed; renaming, removing or
//! changing the meaning of a field requires a new major version.

mod discovery;

pub use discovery::{AccessMode, Discovery, MediaInfo, ProtocolRange, ServerInfo};

/// The protocol major versions this build implements.
pub const PROTOCOL: ProtocolRange = ProtocolRange { min: 1, max: 1 };

/// Path of the discovery document, relative to the server origin.
pub const DISCOVERY_PATH: &str = "/.well-known/partycast";

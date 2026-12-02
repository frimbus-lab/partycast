//! Files sent with messages (ADR 0025, chat.md §10): uploaded on their own,
//! streamed to disk, typed from their bytes, then bound to a message. The
//! sweep collects what nothing references.

pub mod config;
pub mod dimensions;
pub mod names;
pub mod receive;
pub mod records;
pub mod sniff;
pub mod sweep;

pub use config::AttachmentsConfig;

//! What the `PartyCast` client does without a user interface (ADR 0039).
//!
//! Nothing here may name the UI framework: the app crate draws what this crate
//! decides, so another shell, such as a mobile one, can be put over the same code.

pub mod bench;
pub mod chat;
pub mod launch;
pub mod theme;

/// The name this developer preview goes by, in window titles and logs.
pub const PRODUCT_NAME: &str = "PartyCast Client Rust";

/// This build's version, from the app's manifest.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

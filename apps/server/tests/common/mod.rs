//! Setup shared by the integration tests.

use std::path::Path;

use partycast_protocol::AccessMode;
use partycast_server::db::Database;
use partycast_server::{Config, http, keys};

pub const ORIGIN: &str = "http://localhost:8480";

pub fn config(data_dir: &Path) -> Config {
    Config {
        listen: "127.0.0.1:0".parse().unwrap(),
        origin: ORIGIN.parse().unwrap(),
        data_dir: data_dir.to_path_buf(),
        server_name: "Os Amigos".into(),
        livekit: None,
        access: vec![AccessMode::Invite],
    }
}

/// A server on `data_dir`, with media proxied to `livekit_url` if given.
pub fn state(data_dir: &Path, livekit_url: Option<String>) -> http::AppState {
    let key = keys::load_or_create(data_dir).unwrap();
    let db = Database::open(data_dir).unwrap();
    http::AppState::new(&config(data_dir), key, db, livekit_url)
}

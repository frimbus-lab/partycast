//! A stand-in for LiveKit's `RoomService`, for tests that check which calls
//! the server makes without running LiveKit: it lists the rooms a test gives
//! it and records every call. `tests/livekit.rs` checks the same flows
//! against the real LiveKit.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use axum::extract::{Path, State};
use axum::routing::post;
use axum::{Json, Router};
use serde_json::{Value, json};

use super::media::eventually;

#[derive(Default)]
struct Rooms {
    /// Participants of each room, as `ListParticipants` returns them.
    rooms: BTreeMap<String, Vec<Value>>,
    /// Every call: its method and body.
    calls: Vec<(String, Value)>,
}

pub struct FakeLiveKit {
    pub url: String,
    rooms: Arc<Mutex<Rooms>>,
}

impl FakeLiveKit {
    /// Starts it on a free loopback port, for the rest of the test.
    pub async fn start() -> Self {
        let rooms = Arc::new(Mutex::new(Rooms::default()));
        let router = Router::new()
            .route("/twirp/livekit.RoomService/{method}", post(call))
            .with_state(Arc::clone(&rooms));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        Self { url, rooms }
    }

    /// Lists `room` with these participants from now on.
    pub fn set_room(&self, room: &str, participants: Vec<Value>) {
        let mut rooms = self.rooms.lock().unwrap();
        rooms.rooms.insert(room.to_owned(), participants);
    }

    /// The bodies of the calls to `method` so far.
    pub fn calls(&self, method: &str) -> Vec<Value> {
        let rooms = self.rooms.lock().unwrap();
        (rooms.calls.iter())
            .filter(|(called, _)| called == method)
            .map(|(_, body)| body.clone())
            .collect()
    }

    /// Waits for the server to ask for `room` to be deleted.
    pub async fn deleted(&self, room: &str) {
        let asked = json!({ "room": room });
        eventually(&format!("{room} is deleted"), || {
            let deleted = self.calls("DeleteRoom").contains(&asked);
            async move { deleted }
        })
        .await;
    }

    /// Waits for the server to ask for `identity` to leave `room`.
    pub async fn removed(&self, room: &str, identity: &str) {
        let asked = json!({ "room": room, "identity": identity });
        eventually(&format!("{identity} leaves {room}"), || {
            let removed = self.calls("RemoveParticipant").contains(&asked);
            async move { removed }
        })
        .await;
    }

    /// Whether the server asked for `identity` to leave any room.
    pub fn was_removed(&self, identity: &str) -> bool {
        (self.calls("RemoveParticipant").iter()).any(|body| body["identity"] == identity)
    }
}

async fn call(
    State(rooms): State<Arc<Mutex<Rooms>>>,
    Path(method): Path<String>,
    Json(body): Json<Value>,
) -> Json<Value> {
    let mut rooms = rooms.lock().unwrap();
    rooms.calls.push((method.clone(), body.clone()));
    let room = body["room"].as_str().unwrap_or_default().to_owned();
    Json(match method.as_str() {
        "ListRooms" => {
            let names: Vec<Value> = rooms
                .rooms
                .keys()
                .map(|name| json!({ "name": name }))
                .collect();
            json!({ "rooms": names })
        }
        "ListParticipants" => {
            json!({ "participants": rooms.rooms.get(&room).cloned().unwrap_or_default() })
        }
        "DeleteRoom" => {
            rooms.rooms.remove(&room);
            json!({})
        }
        "RemoveParticipant" => {
            let identity = body["identity"].clone();
            if let Some(participants) = rooms.rooms.get_mut(&room) {
                participants.retain(|participant| participant["identity"] != identity);
            }
            json!({})
        }
        _ => json!({}),
    })
}

/// A participant as `ListParticipants` describes it: active, joined at
/// `joined_at_ms`, with `metadata` and `permission` as given.
pub fn listed(identity: &str, joined_at_ms: u64, metadata: &str, permission: &Value) -> Value {
    json!({
        "sid": format!("PA_{identity}"),
        "identity": identity,
        "state": "ACTIVE",
        "metadata": metadata,
        "joined_at_ms": joined_at_ms.to_string(),
        "permission": permission,
        "tracks": [],
    })
}

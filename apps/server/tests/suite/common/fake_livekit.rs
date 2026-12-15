//! A stand-in for LiveKit's `RoomService`, for tests that check which calls
//! the server makes without running LiveKit: it lists the rooms a test gives
//! it and records every call. `tests/suite/livekit.rs` checks the same flows
//! against the real LiveKit.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde_json::{Value, json};

use super::media::eventually;

#[derive(Default)]
struct Recorded {
    /// Participants of each room, as `ListParticipants` returns them.
    rooms: BTreeMap<String, Vec<Value>>,
    /// Every call: its method and body.
    calls: Vec<(String, Value)>,
    /// How many more calls to each method fail, as an unavailable LiveKit's.
    failing: BTreeMap<String, usize>,
    /// Each room's metadata, as `UpdateRoomMetadata` set it.
    metadata: BTreeMap<String, String>,
}

pub struct FakeLiveKit {
    pub url: String,
    rooms: Arc<Mutex<Recorded>>,
}

impl FakeLiveKit {
    /// Starts it on a free loopback port, for the rest of the test.
    pub async fn start() -> Self {
        let rooms = Arc::new(Mutex::new(Recorded::default()));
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

    /// Stops listing `room`, as LiveKit does once it lost it by restarting.
    pub fn forget(&self, room: &str) {
        let mut rooms = self.rooms.lock().unwrap();
        rooms.rooms.remove(room);
        rooms.metadata.remove(room);
    }

    /// Waits for the server to have asked `times` times for `room` to be
    /// created, letting at most `limit` participants in.
    pub async fn created(&self, room: &str, limit: u32, times: usize) {
        let asked = json!({ "name": room, "max_participants": limit });
        eventually(&format!("{room} is created {times} times"), || {
            let created = self
                .calls("CreateRoom")
                .iter()
                .filter(|b| **b == asked)
                .count();
            async move { created == times }
        })
        .await;
    }

    /// Refuses the next `times` calls to `method`, as LiveKit does when it
    /// cannot serve them; they are still recorded.
    pub fn fail(&self, method: &str, times: usize) {
        let mut rooms = self.rooms.lock().unwrap();
        rooms.failing.insert(method.to_owned(), times);
    }

    /// The bodies of the calls to `method` so far.
    pub fn calls(&self, method: &str) -> Vec<Value> {
        let rooms = self.rooms.lock().unwrap();
        (rooms.calls.iter())
            .filter(|(called, _)| called == method)
            .map(|(_, body)| body.clone())
            .collect()
    }

    /// Waits for the server to have set `room`'s metadata `times` times, the
    /// last to the guest count `watching`.
    pub async fn watching(&self, room: &str, watching: u32, times: usize) {
        let wanted = json!({ "v": 1, "watching": watching });
        let what = format!("{room} shows {watching} watching, written {times} times");
        eventually(&what, || {
            let written = self.metadata(room);
            let shown = written.len() == times && written.last() == Some(&wanted);
            async move { shown }
        })
        .await;
    }

    /// Every metadata the server set for `room`, in order, as JSON.
    pub fn metadata(&self, room: &str) -> Vec<Value> {
        (self.calls("UpdateRoomMetadata").into_iter())
            .filter(|body| body["room"] == room)
            .map(|body| serde_json::from_str(body["metadata"].as_str().unwrap()).unwrap())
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
    State(rooms): State<Arc<Mutex<Recorded>>>,
    Path(method): Path<String>,
    Json(body): Json<Value>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let mut rooms = rooms.lock().unwrap();
    rooms.calls.push((method.clone(), body.clone()));
    if let Some(left) = rooms.failing.get_mut(&method).filter(|left| **left > 0) {
        *left -= 1;
        let error = json!({ "code": "unavailable", "msg": "try again" });
        return Err((StatusCode::SERVICE_UNAVAILABLE, Json(error)));
    }
    Ok(Json(answer(&mut rooms, &method, &body)))
}

/// What LiveKit answers to `method` with `body`, changing `rooms` as it would.
fn answer(rooms: &mut Recorded, method: &str, body: &Value) -> Value {
    let room = body["room"].as_str().unwrap_or_default().to_owned();
    match method {
        "ListRooms" => list(rooms),
        "UpdateRoomMetadata" => {
            let metadata = body["metadata"].as_str().unwrap_or_default().to_owned();
            rooms.metadata.insert(room, metadata);
            json!({})
        }
        "ListParticipants" => {
            json!({ "participants": rooms.rooms.get(&room).cloned().unwrap_or_default() })
        }
        "DeleteRoom" => {
            rooms.rooms.remove(&room);
            rooms.metadata.remove(&room);
            json!({})
        }
        "RemoveParticipant" => {
            let identity = body["identity"].clone();
            if let Some(participants) = rooms.rooms.get_mut(&room) {
                participants.retain(|participant| participant["identity"] != identity);
            }
            json!({})
        }
        "CreateRoom" => create(rooms, body),
        _ => json!({}),
    }
}

/// Every room, with the metadata the server set.
fn list(rooms: &Recorded) -> Value {
    let listed: Vec<Value> = (rooms.rooms.keys())
        .map(|name| {
            let metadata = rooms.metadata.get(name).cloned().unwrap_or_default();
            json!({ "name": name, "metadata": metadata })
        })
        .collect();
    json!({ "rooms": listed })
}

/// Creates the room `body` names, if LiveKit does not hold it already.
fn create(rooms: &mut Recorded, body: &Value) -> Value {
    let name = body["name"].as_str().unwrap_or_default().to_owned();
    rooms.rooms.entry(name.clone()).or_default();
    json!({ "name": name, "max_participants": body["max_participants"] })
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

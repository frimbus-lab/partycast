//! LiveKit's `RoomService` API (Twirp with JSON bodies), signed with this
//! server's own key.

use std::time::Duration;

use anyhow::{Context, bail};
use axum::body::Body;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{Method, Request};
use http_body_util::BodyExt;
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use partycast_protocol::MediaSource;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use super::models::{Participant, Participants, Room, Rooms};
use super::{Credentials, LiveKit, auth};
use crate::db::unix_time;

/// LiveKit answers on the same machine or network; anything slower is down.
const TIMEOUT: Duration = Duration::from_secs(5);
/// Response bodies larger than this are refused.
const MAX_RESPONSE: usize = 4 << 20;

#[derive(Debug, Clone)]
pub struct RoomService {
    client: Client<HttpConnector, Body>,
    url: String,
    api: Credentials,
}

impl RoomService {
    pub fn new(livekit: &LiveKit) -> Self {
        Self {
            client: Client::builder(TokioExecutor::new()).build_http(),
            url: livekit.url.clone(),
            api: livekit.api.clone(),
        }
    }

    /// The names of every room on the LiveKit server, this server's or not.
    ///
    /// # Errors
    /// Fails when LiveKit is unreachable or refuses the call.
    pub async fn list_rooms(&self) -> anyhow::Result<Vec<String>> {
        let rooms = self.rooms().await?;
        Ok(rooms.into_iter().map(|room| room.name).collect())
    }

    /// Every room on the LiveKit server, this server's or not.
    ///
    /// # Errors
    /// Fails when LiveKit is unreachable or refuses the call.
    pub async fn rooms(&self) -> anyhow::Result<Vec<Room>> {
        let rooms: Rooms = self.call("ListRooms", "", json!({})).await?;
        Ok(rooms.rooms)
    }

    /// # Errors
    /// Fails when LiveKit is unreachable or refuses the call.
    pub async fn list_participants(&self, room: &str) -> anyhow::Result<Vec<Participant>> {
        let body = json!({ "room": room });
        let listed: Participants = self.call("ListParticipants", room, body).await?;
        Ok(listed.participants)
    }

    /// Disconnects a participant. Succeeds if it is not in the room.
    ///
    /// # Errors
    /// Fails when LiveKit is unreachable or refuses the call.
    pub async fn remove_participant(&self, room: &str, identity: &str) -> anyhow::Result<()> {
        let body = json!({ "room": room, "identity": identity });
        self.call_absent_ok("RemoveParticipant", room, body).await
    }

    /// Replaces what a participant may publish, media `sources` and data
    /// when `data`; LiveKit unpublishes tracks of sources no longer allowed.
    ///
    /// # Errors
    /// Fails when LiveKit is unreachable or refuses the call.
    pub async fn set_sources(
        &self,
        room: &str,
        identity: &str,
        sources: &[MediaSource],
        data: bool,
    ) -> anyhow::Result<()> {
        let names: Vec<String> = (sources.iter())
            .filter_map(|&source| auth::source_name(source))
            .map(str::to_ascii_uppercase)
            .collect();
        let permission = json!({
            "canSubscribe": true,
            "canPublish": !names.is_empty(),
            "canPublishData": data,
            "canUpdateMetadata": false,
            "canPublishSources": names,
        });
        let body = json!({ "room": room, "identity": identity, "permission": permission });
        self.call_absent_ok("UpdateParticipant", room, body).await
    }

    /// Creates `room`, letting at most `max_participants` in at once. A room
    /// that exists keeps the limit it was created with: LiveKit changes only
    /// what it stores, not the room that runs.
    ///
    /// # Errors
    /// Fails when LiveKit is unreachable or refuses the call.
    pub async fn create_room(&self, room: &str, max_participants: u32) -> anyhow::Result<()> {
        let body = json!({ "name": room, "max_participants": max_participants });
        self.call::<Value>("CreateRoom", room, body).await.map(drop)
    }

    /// Sets `room`'s metadata, which LiveKit sends every participant at once
    /// and to each one that joins.
    ///
    /// # Errors
    /// Fails when LiveKit is unreachable or refuses the call, such as for a
    /// room it does not hold.
    pub async fn set_room_metadata(&self, room: &str, metadata: &str) -> anyhow::Result<()> {
        let body = json!({ "room": room, "metadata": metadata });
        self.call::<Value>("UpdateRoomMetadata", room, body)
            .await
            .map(drop)
    }

    /// Ends a room, disconnecting everyone in it. Succeeds if it is not open.
    ///
    /// # Errors
    /// Fails when LiveKit is unreachable or refuses the call.
    pub async fn delete_room(&self, room: &str) -> anyhow::Result<()> {
        self.call_absent_ok("DeleteRoom", room, json!({ "room": room }))
            .await
    }

    /// Like [`RoomService::call`], where a missing room or participant means
    /// there is nothing left to do.
    async fn call_absent_ok(&self, method: &str, room: &str, body: Value) -> anyhow::Result<()> {
        match self.call::<Value>(method, room, body).await {
            Err(error) if format!("{error:#}").contains("not_found") => Ok(()),
            result => result.map(drop),
        }
    }

    /// A signed request for `method`, administering `room` if not empty.
    fn request(&self, method: &str, room: &str, body: &Value) -> anyhow::Result<Request<Body>> {
        let token = auth::api_token(&self.api, room, u64::try_from(unix_time())?);
        Ok(Request::builder()
            .method(Method::POST)
            .uri(format!("{}/twirp/livekit.RoomService/{method}", self.url))
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))?)
    }

    /// Calls `method`, administering `room` when it is not empty.
    async fn call<T: DeserializeOwned>(
        &self,
        method: &str,
        room: &str,
        body: Value,
    ) -> anyhow::Result<T> {
        let request = self.request(method, room, &body)?;
        let response = tokio::time::timeout(TIMEOUT, self.client.request(request))
            .await
            .with_context(|| format!("LiveKit {method} timed out"))?
            .with_context(|| format!("LiveKit {method} is unreachable"))?;
        let status = response.status();
        let limited = http_body_util::Limited::new(response.into_body(), MAX_RESPONSE);
        let bytes = tokio::time::timeout(TIMEOUT, limited.collect())
            .await
            .with_context(|| format!("LiveKit {method} timed out"))?
            .map_err(|error| anyhow::anyhow!("LiveKit {method} failed: {error}"))?
            .to_bytes();
        if !status.is_success() {
            bail!(
                "LiveKit {method} answered {status}: {}",
                String::from_utf8_lossy(&bytes)
            );
        }
        serde_json::from_slice(&bytes).with_context(|| format!("LiveKit {method} answered oddly"))
    }
}

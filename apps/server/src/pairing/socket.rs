//! `POST /pairing` and the relay's WebSocket, `GET /pairing/{slot}`
//! (joining §6). The relay forwards `data` as it came and logs none of it.

use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::State;
use axum::extract::ws::{CloseFrame, Message as WsMessage, WebSocket, WebSocketUpgrade};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use data_encoding::BASE64URL_NOPAD;
use partycast_identity::PairingSlot;
use partycast_protocol::{PairingEnd, PairingFrame, PairingSlotInfo, pairing_close};
use tokio::sync::watch;
use tokio::time::{Instant, interval_at, timeout};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::slot::{Relayed, Seat};
use super::{LIFETIME, Side, Slot};
use crate::api::{ApiError, ApiPath, Authenticated, ClientIp, ErrorBody};
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::RateLimited;
use crate::sessions;

/// How long a new connection may take to say which side it is.
const FIRST_FRAME: Duration = Duration::from_secs(10);
/// How often the relay pings, so proxies keep a waiting connection open.
const PING: Duration = Duration::from_secs(30);
/// The largest WebSocket message read: anything larger is over the
/// pairing's total anyway, and closes the connection.
const MAX_MESSAGE: usize = 3 * 1024 * 1024;
/// A device that cannot take a frame for this long has stopped reading.
const SEND_TIMEOUT: Duration = Duration::from_secs(10);
/// The close code of a normal closure, after an `end` frame.
const NORMAL: u16 = 1000;

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(open))
        .routes(routes!(connect))
}

/// Opens a pairing slot for 10 minutes, ending the member's earlier one.
#[utoipa::path(
    post, path = "/pairing",
    operation_id = "openPairingSlot", tag = "pairing",
    security(("session" = [])),
    responses(
        (status = 201, body = PairingSlotInfo),
        (status = 401, body = ErrorBody, description = "No valid session (`unauthorized`)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn open(
    State(state): State<AppState>,
    session: Authenticated,
) -> Result<(StatusCode, Json<PairingSlotInfo>), ApiError> {
    state.limit(Limit::Change, Client::Member(session.member.id))?;
    let slot = state.relay.open(session.member.id)?;
    let expires_at = unix_time().unsigned_abs() + LIFETIME.as_secs();
    let info = PairingSlotInfo {
        slot: slot.to_string(),
        expires_at,
    };
    Ok((StatusCode::CREATED, Json(info)))
}

/// `{slot}` in a path.
#[derive(Debug, serde::Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Path)]
struct SlotPath {
    /// The slot, in Crockford base32: any letter case, `I` and `L` read as
    /// `1`, `O` as `0`, hyphens ignored.
    slot: String,
}

/// Joins a pairing slot as its host or its guest.
///
/// The frames and limits are specified in `docs/spec/joining.md` §6.
#[utoipa::path(
    get, path = "/pairing/{slot}",
    operation_id = "joinPairingSlot", tag = "pairing",
    params(SlotPath),
    responses(
        (status = 101, description = "Switching to the WebSocket protocol"),
        (status = 400, description = "Not a valid WebSocket handshake (plain text)"),
        (status = 404, body = ErrorBody, description = "No open slot has this name (`not_found`)"),
        (status = 426, description = "The request did not ask to upgrade (plain text)"),
        (status = 429, response = RateLimited),
    ),
)]
async fn connect(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    ApiPath(SlotPath { slot }): ApiPath<SlotPath>,
    ws: WebSocketUpgrade,
) -> Response {
    // Before the lookup, so the limit also covers guesses at slots.
    if let Err(limited) = state.limit(Limit::Pairing, Client::address(ip)) {
        return limited.into_response();
    }
    let found = (slot.parse::<PairingSlot>().ok()).and_then(|id| Some((id, state.relay.find(id)?)));
    let Some((id, slot)) = found else {
        return ApiError::missing("pairing slot").into_response();
    };
    ws.max_message_size(MAX_MESSAGE)
        .max_frame_size(MAX_MESSAGE)
        .on_upgrade(move |socket| run(Pairing { state, id, slot }, socket))
}

/// A connection's slot.
struct Pairing {
    state: AppState,
    id: PairingSlot,
    slot: Arc<Slot>,
}

/// How a connection ends.
enum Outcome {
    /// The pairing ended: the relay says why, then closes normally.
    Ended(PairingEnd),
    /// This side disconnected.
    Left,
    /// This side broke the rules, after taking its seat.
    Broke(u16),
    /// This side never took a seat; the slot carries on.
    Refused(u16),
}

async fn run(pairing: Pairing, mut socket: WebSocket) {
    let outcome = match claim(&pairing, &mut socket).await {
        Ok(seat) => pairing.relay(&mut socket, seat).await,
        Err(code) => Outcome::Refused(code),
    };
    let close = match outcome {
        Outcome::Ended(reason) => {
            let _ = send(&mut socket, &PairingFrame::End { reason }).await;
            Some((NORMAL, "pairing ended"))
        }
        Outcome::Left => None,
        Outcome::Broke(code) | Outcome::Refused(code) => Some((code, reason(code))),
    };
    if matches!(outcome, Outcome::Left | Outcome::Broke(_)) {
        pairing.state.relay.end(pairing.id, PairingEnd::PeerLeft);
    }
    if let Some((code, reason)) = close {
        let frame = CloseFrame {
            code,
            reason: reason.into(),
        };
        let _ = transmit(&mut socket, WsMessage::Close(Some(frame))).await;
    }
}

const fn reason(code: u16) -> &'static str {
    match code {
        pairing_close::UNAUTHORIZED => "not the session of the slot's member",
        pairing_close::TAKEN => "this side of the slot is taken",
        _ => "expected host or guest, then data",
    }
}

/// Reads the first frame and takes the seat it names.
async fn claim(pairing: &Pairing, socket: &mut WebSocket) -> Result<Seat, u16> {
    let Ok(Some(Ok(WsMessage::Text(text)))) = timeout(FIRST_FRAME, socket.recv()).await else {
        return Err(pairing_close::PROTOCOL);
    };
    let side = match serde_json::from_str(&text) {
        Ok(PairingFrame::Host { token }) => {
            pairing.host_may(token).await?;
            Side::Host
        }
        Ok(PairingFrame::Guest) => Side::Guest,
        _ => return Err(pairing_close::PROTOCOL),
    };
    pairing.slot.take(side).ok_or(pairing_close::TAKEN)
}

/// What one frame from a seated side leads to.
enum Next {
    Continue,
    Stop(Outcome),
}

impl Pairing {
    /// Refuses a host whose token is not a live session of the slot's member.
    async fn host_may(&self, token: String) -> Result<(), u16> {
        let signed = self
            .state
            .db
            .call(move |connection| {
                Ok::<_, anyhow::Error>(sessions::authenticate(connection, &token, unix_time())?)
            })
            .await;
        match signed {
            Ok(Some(signed)) if signed.member.id == self.slot.member_id() => Ok(()),
            _ => Err(pairing_close::UNAUTHORIZED),
        }
    }

    /// Forwards frames both ways until the pairing ends or this side goes.
    async fn relay(&self, socket: &mut WebSocket, mut seat: Seat) -> Outcome {
        let mut ended = self.slot.ended();
        let mut pings = interval_at(Instant::now() + PING, PING);
        loop {
            // Queued frames first: what a side sent before it left, or before
            // the slot's time was over, still reaches the other side.
            let next = tokio::select! {
                biased;
                relayed = seat.inbound.recv() => deliver(socket, relayed).await,
                reason = ended_with(&mut ended) => Next::Stop(Outcome::Ended(reason)),
                message = socket.recv() => self.receive(seat.side, message),
                _ = pings.tick() => ping(socket).await,
            };
            if let Next::Stop(outcome) = next {
                return outcome;
            }
        }
    }

    /// Acts on what this side sent.
    fn receive(&self, side: Side, message: Option<Result<WsMessage, axum::Error>>) -> Next {
        let broke = Next::Stop(Outcome::Broke(pairing_close::PROTOCOL));
        match message {
            Some(Ok(WsMessage::Text(text))) => match serde_json::from_str(&text) {
                Ok(PairingFrame::Data { data }) => self.forward(side, data).unwrap_or(broke),
                Ok(PairingFrame::Unknown) => Next::Continue,
                _ => broke,
            },
            Some(Ok(WsMessage::Ping(_) | WsMessage::Pong(_))) => Next::Continue,
            Some(Ok(WsMessage::Binary(_))) => broke,
            Some(Ok(WsMessage::Close(_)) | Err(_)) | None => Next::Stop(Outcome::Left),
        }
    }

    /// Queues `data` for the other side, or ends the pairing when it goes
    /// over the limits. `None` when `data` is not base64url.
    fn forward(&self, side: Side, data: String) -> Option<Next> {
        let bytes = BASE64URL_NOPAD.decode(data.as_bytes()).ok()?.len();
        if let Err(reason) = self.slot.forward(side, data, bytes) {
            // Both sides hear it at their next turn, this one included.
            self.state.relay.end(self.id, reason);
        }
        Some(Next::Continue)
    }
}

/// Resolves with the reason once the pairing ends, even if it already has.
async fn ended_with(ended: &mut watch::Receiver<Option<PairingEnd>>) -> PairingEnd {
    loop {
        if let Some(reason) = *ended.borrow_and_update() {
            return reason;
        }
        if ended.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

/// Sends what the other side or the relay passed on.
async fn deliver(socket: &mut WebSocket, relayed: Option<Relayed>) -> Next {
    let frame = match relayed {
        Some(Relayed::Peer) => PairingFrame::Peer,
        Some(Relayed::Data(data)) => PairingFrame::Data { data },
        None => return Next::Stop(Outcome::Left),
    };
    match send(socket, &frame).await {
        Ok(()) => Next::Continue,
        Err(()) => Next::Stop(Outcome::Left),
    }
}

async fn ping(socket: &mut WebSocket) -> Next {
    match transmit(socket, WsMessage::Ping(Vec::new().into())).await {
        Ok(()) => Next::Continue,
        Err(()) => Next::Stop(Outcome::Left),
    }
}

async fn send(socket: &mut WebSocket, frame: &PairingFrame) -> Result<(), ()> {
    let text = serde_json::to_string(frame).map_err(|_| ())?;
    transmit(socket, WsMessage::Text(text.into())).await
}

/// Sends a message; failing or stalling means the other end is gone.
async fn transmit(socket: &mut WebSocket, message: WsMessage) -> Result<(), ()> {
    match timeout(SEND_TIMEOUT, socket.send(message)).await {
        Ok(Ok(())) => Ok(()),
        _ => Err(()),
    }
}

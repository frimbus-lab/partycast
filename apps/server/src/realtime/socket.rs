//! One realtime connection: a `hello`, then events out and typing in.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::State;
use axum::extract::ws::{CloseFrame, Message as WsMessage, WebSocket, WebSocketUpgrade};
use axum::response::{IntoResponse, Response};
use partycast_protocol::{
    ChannelKind, ClientFrame, ClientStatus, Cursor, Member, ServerFrame, close,
};
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::sync::watch;
use tokio::time::{Instant, MissedTickBehavior, interval_at, sleep_until, timeout};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::hub::{Event, Hub, Subscription};
use super::presence::{StatusThrottle, Throttle};
use crate::api::ClientIp;
use crate::db::unix_time;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::voice::state::Switches;
use crate::{channels, sessions};

/// How long a new connection may take to send `hello`.
const HELLO_TIMEOUT: Duration = Duration::from_secs(10);
/// How often the server pings and checks that the session is still valid.
const HEARTBEAT: Duration = Duration::from_secs(30);
/// A client that has sent nothing, not even a pong, for this long is gone.
/// Checked at each heartbeat, so a dead client goes within `SILENCE + HEARTBEAT`.
const SILENCE: Duration = Duration::from_secs(75);
/// A client that cannot take a frame for this long has stopped reading.
const SEND_TIMEOUT: Duration = Duration::from_secs(10);
/// Voice switch changes closer together than this wait.
const SWITCH_INTERVAL: Duration = Duration::from_secs(1);
/// Typing frames closer together than this are ignored.
const TYPING_INTERVAL: Duration = Duration::from_secs(3);
/// Client frames are small; anything larger is abuse.
const MAX_FRAME: usize = 16 * 1024;
/// The standard close code for a server going down.
const GOING_AWAY: u16 = 1001;

/// Why a connection ends: the peer left, or the server closes it with a code.
type End = Option<(u16, &'static str)>;

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(upgrade))
}

/// Opens the event stream.
///
/// The first frame must be `hello`; the frames are specified in
/// `docs/spec/realtime.md`.
#[utoipa::path(
    get, path = "/realtime",
    operation_id = "openRealtime", tag = "realtime",
    responses(
        (status = 101, description = "Switching to the WebSocket protocol"),
        (status = 400, description = "Not a valid WebSocket handshake (plain text)"),
        (status = 426, description = "The request did not ask to upgrade (plain text)"),
        (status = 429, response = crate::openapi::RateLimited),
    ),
)]
async fn upgrade(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    ws: WebSocketUpgrade,
) -> Response {
    if let Err(error) = state.limit(Limit::Connect, Client::address(ip)) {
        return error.into_response();
    }
    ws.max_message_size(MAX_FRAME)
        .on_upgrade(move |socket| run(state, socket))
}

async fn run(state: AppState, mut socket: WebSocket) {
    let (member, token, cursor) = match hello(&state, &mut socket).await {
        Ok(signed_in) => signed_in,
        Err(end) => return finish(socket, end).await,
    };
    let Some(subscription) = state.hub.connect(member.id, cursor.as_ref()) else {
        let end = Some((close::TOO_MANY_CONNECTIONS, "too many connections"));
        return finish(socket, end).await;
    };
    let online = Online {
        hub: Arc::clone(&state.hub),
        member_id: member.id,
        connection: subscription.connection,
    };
    let served = serve(&state, &mut socket, member, &token, subscription).await;
    finish(socket, served.err().flatten()).await;
    // Only now, with the close frame sent, may shutdown stop waiting for it.
    drop(online);
}

/// Unregisters the connection when it ends, however it ends, so a member is
/// never left shown online.
struct Online {
    hub: Arc<Hub>,
    member_id: u64,
    connection: u64,
}

impl Drop for Online {
    fn drop(&mut self) {
        self.hub.disconnect(self.member_id, self.connection);
    }
}

/// Waits for `hello` and checks its session token.
async fn hello(
    state: &AppState,
    socket: &mut WebSocket,
) -> Result<(Member, String, Option<Cursor>), End> {
    let protocol = Some((close::PROTOCOL, "expected hello"));
    let Ok(Some(Ok(WsMessage::Text(text)))) = timeout(HELLO_TIMEOUT, socket.recv()).await else {
        return Err(protocol);
    };
    let Ok(ClientFrame::Hello { token, resume }) = serde_json::from_str(&text) else {
        return Err(protocol);
    };
    match authenticate(state, &token).await {
        Some(member) => Ok((member, token, resume)),
        None => Err(Some((close::UNAUTHORIZED, "invalid session"))),
    }
}

async fn serve(
    state: &AppState,
    socket: &mut WebSocket,
    member: Member,
    token: &str,
    subscription: Subscription,
) -> Result<(), End> {
    let (member_id, connection) = (member.id, subscription.connection);
    let mut receiver = greet(socket, member, subscription).await?;
    let mut heartbeat = interval_at(Instant::now() + HEARTBEAT, HEARTBEAT);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let mut closing = state.hub.closing();
    let mut client = Peer {
        state,
        member_id,
        connection,
        token,
        heard_at: Instant::now(),
        typed_at: None,
        status: StatusThrottle::default(),
        switches: Throttle::new(SWITCH_INTERVAL),
    };
    loop {
        // In this order, so a `pong` never overtakes an event queued before its `ping`.
        tokio::select! {
            biased;
            () = shutting_down(&mut closing) => {
                return Err(Some((GOING_AWAY, "server shutting down")));
            }
            event = receiver.recv() => forward(socket, member_id, event).await?,
            frame = socket.recv() => answer(socket, client.receive(frame).await?).await?,
            () = until(client.status.due()) => client.report_due(),
            () = until(client.switches.due()) => client.switch(None),
            _ = heartbeat.tick() => client.beat(socket).await?,
        }
    }
}

/// Sends the answer to a client frame, if it has one.
async fn answer(socket: &mut WebSocket, reply: Option<ServerFrame>) -> Result<(), End> {
    match reply {
        Some(frame) => send(socket, &frame).await,
        None => Ok(()),
    }
}

/// Resolves at `due`, or never without one.
async fn until(due: Option<Instant>) {
    match due {
        Some(due) => sleep_until(due).await,
        None => std::future::pending().await,
    }
}

/// Sends `ready` and the missed events, and returns the live event stream.
async fn greet(
    socket: &mut WebSocket,
    member: Member,
    subscription: Subscription,
) -> Result<broadcast::Receiver<Arc<Event>>, End> {
    let Subscription {
        receiver,
        replay,
        resumed,
        cursor,
        presences,
        voice,
        ..
    } = subscription;
    let ready = ServerFrame::Ready {
        member,
        online: presences
            .iter()
            .map(|presence| presence.member_id)
            .collect(),
        presences: Some(presences),
        cursor,
        resumed,
        voice,
    };
    send(socket, &ready).await?;
    for event in replay {
        send(socket, &event.frame).await?;
    }
    Ok(receiver)
}

/// Resolves once the server starts shutting down, even if it already has.
async fn shutting_down(closing: &mut watch::Receiver<bool>) {
    // Mapping the result away drops its non-`Send` guard before returning.
    let _ = closing.wait_for(|closing| *closing).await;
}

/// Sends an event on if it is meant for this member, then closes the
/// connection if the event removed them.
async fn forward(
    socket: &mut WebSocket,
    member_id: u64,
    event: Result<Arc<Event>, RecvError>,
) -> Result<(), End> {
    match event {
        Ok(event) if event.is_for(member_id) => {
            send(socket, &event.frame).await?;
            match event.closing(member_id) {
                Some(code) => Err(Some((code, removal_reason(code)))),
                None => Ok(()),
            }
        }
        Ok(_) => Ok(()),
        Err(RecvError::Lagged(_)) => Err(Some((close::LAGGING, "resume from your cursor"))),
        Err(RecvError::Closed) => Err(None),
    }
}

/// The close reason sent with a removal's close code.
const fn removal_reason(code: u16) -> &'static str {
    if code == close::BANNED {
        "banned from this server"
    } else {
        "removed from this server"
    }
}

/// The signed-in client on the other end, as the event loop tracks it.
struct Peer<'a> {
    state: &'a AppState,
    member_id: u64,
    connection: u64,
    token: &'a str,
    heard_at: Instant,
    typed_at: Option<Instant>,
    status: StatusThrottle,
    switches: Throttle<Switches>,
}

impl Peer<'_> {
    /// Handles one client frame, returning the frame to answer it with, if any.
    async fn receive(
        &mut self,
        frame: Option<Result<WsMessage, axum::Error>>,
    ) -> Result<Option<ServerFrame>, End> {
        let Some(Ok(frame)) = frame else {
            return Err(None);
        };
        self.heard_at = Instant::now();
        match frame {
            WsMessage::Text(text) => self.frame(&text).await,
            WsMessage::Close(_) => Err(None),
            WsMessage::Binary(_) | WsMessage::Ping(_) | WsMessage::Pong(_) => Ok(None),
        }
    }

    /// Acts on a text frame after `hello`; returns the answer to send, if any.
    async fn frame(&mut self, text: &str) -> Result<Option<ServerFrame>, End> {
        match serde_json::from_str(text) {
            Ok(ClientFrame::Typing { channel_id }) => self.typing(channel_id).await,
            Ok(ClientFrame::Status { status }) => self.report(status),
            Ok(ClientFrame::Voice {
                self_mute,
                self_deaf,
            }) => self.switch(Some(Switches {
                self_mute,
                self_deaf,
            })),
            Ok(ClientFrame::Ping { nonce }) => return Ok(Some(ServerFrame::Pong { nonce })),
            Ok(ClientFrame::Unknown) => {}
            Ok(ClientFrame::Hello { .. }) | Err(_) => {
                return Err(Some((close::PROTOCOL, "unexpected frame")));
            }
        }
        Ok(None)
    }

    async fn typing(&mut self, channel_id: u64) {
        if self
            .typed_at
            .is_some_and(|at| at.elapsed() < TYPING_INTERVAL)
        {
            return;
        }
        self.typed_at = Some(Instant::now());
        let member_id = self.member_id;
        // Checked and published under the database lock, so typing can never
        // follow the deletion of its channel.
        let _ = self
            .state
            .write(move |connection, hub| {
                let channel = channels::get(connection, channel_id)?;
                if channel.is_some_and(|channel| channel.kind == ChannelKind::Text) {
                    hub.flash(|seq| ServerFrame::Typing {
                        seq,
                        channel_id,
                        member_id,
                    });
                }
                Ok(())
            })
            .await;
    }

    /// Applies a status report now, or once the throttle allows. Statuses
    /// this server does not know are ignored before they reach the throttle.
    fn report(&mut self, status: ClientStatus) {
        if status == ClientStatus::Unknown {
            return;
        }
        if let Some(status) = self.status.report(status, Instant::now()) {
            self.state
                .hub
                .report(self.member_id, self.connection, status);
        }
    }

    /// Applies the status report that was waiting for the throttle.
    fn report_due(&mut self) {
        if let Some(status) = self.status.take_due(Instant::now()) {
            self.state
                .hub
                .report(self.member_id, self.connection, status);
        }
    }

    /// Applies reported voice switches now or once the throttle allows;
    /// `None` applies the ones waiting for it.
    fn switch(&mut self, report: Option<Switches>) {
        let now = Instant::now();
        let due = match report {
            Some(switches) => self.switches.report(switches, now),
            None => self.switches.take_due(now),
        };
        if let Some(switches) = due {
            let member_id = self.member_id;
            self.state
                .hub
                .voice(|voice| voice.report(member_id, switches));
        }
    }

    /// Drops silent clients, closes revoked or expired sessions, and pings.
    async fn beat(&self, socket: &mut WebSocket) -> Result<(), End> {
        if self.heard_at.elapsed() > SILENCE {
            return Err(None);
        }
        if authenticate(self.state, self.token).await.is_none() {
            return Err(Some((close::UNAUTHORIZED, "session ended")));
        }
        transmit(socket, WsMessage::Ping(Vec::new().into())).await
    }
}

async fn authenticate(state: &AppState, token: &str) -> Option<Member> {
    let token = token.to_owned();
    state
        .db
        .call(move |connection| {
            Ok::<_, anyhow::Error>(sessions::authenticate(connection, &token, unix_time())?)
        })
        .await
        .ok()
        .flatten()
}

async fn send(socket: &mut WebSocket, frame: &ServerFrame) -> Result<(), End> {
    let text = serde_json::to_string(frame).map_err(|_| None)?;
    transmit(socket, WsMessage::Text(text.into())).await
}

/// Sends a message; failing or stalling means the peer is gone.
async fn transmit(socket: &mut WebSocket, message: WsMessage) -> Result<(), End> {
    match timeout(SEND_TIMEOUT, socket.send(message)).await {
        Ok(Ok(())) => Ok(()),
        _ => Err(None),
    }
}

async fn finish(mut socket: WebSocket, end: End) {
    if let Some((code, reason)) = end {
        let frame = CloseFrame {
            code,
            reason: reason.into(),
        };
        let _ = transmit(&mut socket, WsMessage::Close(Some(frame))).await;
    }
}

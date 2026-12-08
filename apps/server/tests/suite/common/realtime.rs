//! A realtime client over a real TCP connection.

use std::net::SocketAddr;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use partycast_server::http::AppState;

use super::{Client, Server};

pub type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub async fn listen(server: &Server) -> SocketAddr {
    serve(server.state.clone()).await
}

/// Serves `state` on a free loopback port.
pub async fn serve(state: AppState) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let router = partycast_server::http::router(state);
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    address
}

pub async fn open(address: SocketAddr) -> Socket {
    let url = format!("ws://{address}/api/v1/realtime");
    tokio_tungstenite::connect_async(url).await.unwrap().0
}

/// Connects, says hello, and returns the socket with its `ready` frame.
pub async fn connect(address: SocketAddr, client: &Client, resume: Value) -> (Socket, Value) {
    let mut socket = open(address).await;
    let mut hello = json!({ "type": "hello", "token": client.token });
    if !resume.is_null() {
        hello["resume"] = resume;
    }
    socket.send(Message::text(hello.to_string())).await.unwrap();
    let ready = next(&mut socket).await;
    assert_eq!(ready["type"], "ready", "{ready}");
    (socket, ready)
}

/// The next JSON frame, skipping pings.
pub async fn next(socket: &mut Socket) -> Value {
    loop {
        let frame = tokio::time::timeout(Duration::from_secs(2), socket.next()).await;
        match frame.expect("a frame within 2 seconds").unwrap().unwrap() {
            Message::Text(text) => return serde_json::from_str(&text).unwrap(),
            Message::Ping(_) | Message::Pong(_) => {}
            other => panic!("unexpected {other:?}"),
        }
    }
}

/// The close code the server ends the connection with.
pub async fn close_code(socket: &mut Socket) -> Option<CloseCode> {
    match socket.next().await {
        Some(Ok(Message::Close(frame))) => frame.map(|frame| frame.code),
        _ => None,
    }
}

/// Sends a client frame.
pub async fn send(socket: &mut Socket, frame: Value) {
    socket.send(Message::text(frame.to_string())).await.unwrap();
}

/// Fails if a frame arrives within `wait`.
pub async fn quiet(socket: &mut Socket, wait: Duration) {
    let frame = tokio::time::timeout(wait, next(socket)).await;
    assert!(frame.is_err(), "unexpected {frame:?}");
}

/// The next frame other than presence, which connections and disconnections
/// send at times a test does not control.
pub async fn next_event(socket: &mut Socket) -> Value {
    loop {
        let frame = next(socket).await;
        if frame["type"] != "presence" {
            return frame;
        }
    }
}

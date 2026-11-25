//! The `/rtc` proxy against a stand-in for LiveKit's signaling endpoint.

use std::net::SocketAddr;

use axum::Router;
use axum::extract::Request;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::routing::get;
use futures_util::{SinkExt, StreamExt};
use partycast_protocol::{AccessMode, Discovery};
use partycast_server::{Config, http, keys};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite;

/// Serves `router` on a random loopback port.
async fn serve(router: Router) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    address
}

/// Echoes the request URI over HTTP and every message over a `WebSocket`.
async fn fake_livekit() -> SocketAddr {
    async fn echo(mut socket: WebSocket) {
        while let Some(Ok(Message::Text(text))) = socket.recv().await {
            let reply = Message::Text(format!("echo: {text}").into());
            if socket.send(reply).await.is_err() {
                break;
            }
        }
    }
    let router = Router::new()
        .route(
            "/rtc/v1",
            get(|ws: WebSocketUpgrade| async { ws.on_upgrade(echo) }),
        )
        .route(
            "/rtc/v1/validate",
            get(|request: Request| async move { format!("validated {}", request.uri()) }),
        );
    serve(router).await
}

/// A PartyCast server whose media points at `livekit`.
async fn partycast(livekit: Option<SocketAddr>) -> SocketAddr {
    let dir = tempfile::tempdir().unwrap().keep();
    let key = keys::load_or_create(&dir).unwrap();
    let config = Config {
        listen: "127.0.0.1:0".parse().unwrap(),
        data_dir: dir,
        server_name: "Os Amigos".into(),
        livekit: None,
        access: vec![AccessMode::Invite],
    };
    let state = http::AppState::new(&config, &key, livekit.map(|a| format!("http://{a}")));
    serve(http::router(state)).await
}

/// Minimal HTTP/1.1 GET returning the status and body, to avoid an HTTP client dependency.
async fn get_text(url: String) -> (u16, String) {
    let rest = url.strip_prefix("http://").unwrap();
    let (host, path) = rest.split_once('/').unwrap();
    let mut stream = TcpStream::connect(host).await.unwrap();
    let request = format!("GET /{path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = String::new();
    stream.read_to_string(&mut raw).await.unwrap();
    let status = raw[9..12].parse().unwrap();
    let body = raw.split_once("\r\n\r\n").unwrap().1.to_owned();
    (status, body)
}

#[tokio::test]
async fn proxies_http_with_path_and_query() {
    let server = partycast(Some(fake_livekit().await)).await;
    let (status, body) = get_text(format!("http://{server}/rtc/v1/validate?access_token=t")).await;
    assert_eq!(status, 200);
    assert!(
        body.ends_with("validated /rtc/v1/validate?access_token=t"),
        "{body}"
    );
}

#[tokio::test]
async fn proxies_websocket_signaling_both_ways() {
    let server = partycast(Some(fake_livekit().await)).await;
    let url = format!("ws://{server}/rtc/v1?access_token=t");
    let (mut socket, _) = tokio_tungstenite::connect_async(url).await.unwrap();
    for text in ["join", "offer"] {
        socket.send(tungstenite::Message::text(text)).await.unwrap();
        let reply = socket.next().await.unwrap().unwrap();
        assert_eq!(reply.into_text().unwrap(), format!("echo: {text}"));
    }
}

#[tokio::test]
async fn reports_bad_gateway_when_livekit_is_down() {
    let unused = TcpListener::bind("127.0.0.1:0")
        .await
        .unwrap()
        .local_addr()
        .unwrap();
    let server = partycast(Some(unused)).await;
    let (status, _) = get_text(format!("http://{server}/rtc/v1/validate")).await;
    assert_eq!(status, 502);
}

#[tokio::test]
async fn media_is_advertised_only_with_livekit() {
    let with = partycast(Some(fake_livekit().await)).await;
    let without = partycast(None).await;
    let discovery = |address: SocketAddr| async move {
        let (_, body) = get_text(format!("http://{address}/.well-known/partycast")).await;
        serde_json::from_str::<Discovery>(&body).unwrap()
    };
    let media = discovery(with).await.media.expect("media is advertised");
    assert_eq!(media.livekit_url, None, "clients use this server's origin");
    assert_eq!(discovery(without).await.media, None);
    assert_eq!(
        get_text(format!("http://{without}/rtc/v1/validate"))
            .await
            .0,
        404
    );
}

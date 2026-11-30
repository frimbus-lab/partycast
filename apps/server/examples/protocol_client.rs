//! A scripted protocol client: joins a running server with an invitation
//! link, chats, and reconnects, checking every step the way the app would.
//!
//! ```text
//! cargo run -p partycast-server --example protocol_client -- <invitation link>
//! ```
//!
//! With `--print-token` before the link, it only joins and prints the session
//! token, for tools such as the API contract tests that need a signed-in
//! member.
//!
//! Plain `http` origins only, which the identity spec allows for loopback.

use std::time::Duration;

use anyhow::{Context, bail, ensure};
use data_encoding::BASE64URL_NOPAD;
use futures_util::{SinkExt, StreamExt};
use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::{Method, Request};
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use partycast_identity::{
    AuthContext, Fingerprint, Origin, PublicKey, SecretSeed, SigningKey, decode_signature,
    derive_member_key, encode_signature, sign_member_auth, verify_server_proof,
};
use partycast_protocol::{Challenge, Discovery, Message, ServerFrame, Session};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::Message as Frame;

type Socket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// The parts of `<origin>/i/<code>#<fingerprint>`.
struct Invitation {
    origin: Origin,
    code: String,
    fingerprint: Fingerprint,
}

struct Api {
    http: Client<HttpConnector, Full<Bytes>>,
    origin: Origin,
    token: Option<String>,
    /// Prints no progress, so that standard output holds only the token.
    quiet: bool,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let print_token = args.first().is_some_and(|arg| arg == "--print-token");
    let link = args
        .pop()
        .context("usage: protocol_client [--print-token] <invitation link>")?;
    let invitation = parse(&link)?;
    let mut api = Api {
        http: Client::builder(TokioExecutor::new()).build_http(),
        origin: invitation.origin.clone(),
        token: None,
        quiet: print_token,
    };
    let session = join(&api, &invitation).await?;
    if print_token {
        println!("{}", session.token);
        return Ok(());
    }
    api.token = Some(session.token.clone());
    chat_and_reconnect(&api, &session).await?;
    println!("protocol client: all steps passed");
    Ok(())
}

/// Checks the server against the invitation, then joins as a fresh device.
async fn join(api: &Api, invitation: &Invitation) -> anyhow::Result<Session> {
    let server_key = discover(api, invitation).await?;
    api.step("discovery matches the pinned fingerprint");
    let key = member_key(&invitation.fingerprint)?;
    let session = sign_in(api, invitation, &server_key, &key).await?;
    api.step(&format!(
        "joined as member {} ({:?})",
        session.member.id, session.member.role
    ));
    Ok(session)
}

fn parse(link: &str) -> anyhow::Result<Invitation> {
    let (rest, fingerprint) = link
        .split_once('#')
        .context("the link has no fingerprint")?;
    let (origin, code) = rest.split_once("/i/").context("the link has no /i/ path")?;
    Ok(Invitation {
        origin: origin.parse().context("the link's origin is invalid")?,
        code: code.to_owned(),
        fingerprint: fingerprint
            .parse()
            .context("the link's fingerprint is invalid")?,
    })
}

async fn discover(api: &Api, invitation: &Invitation) -> anyhow::Result<PublicKey> {
    let discovery: Discovery = api.get("/.well-known/partycast").await?;
    let key: PublicKey = discovery.server.key.parse()?;
    ensure!(
        key.fingerprint() == invitation.fingerprint
            && discovery.server.fingerprint == invitation.fingerprint.as_str(),
        "the server's key does not match the invitation"
    );
    Ok(key)
}

/// A fresh device: a random master seed and the key derived for this server.
fn member_key(server: &Fingerprint) -> anyhow::Result<SigningKey> {
    let mut seed = [0_u8; 32];
    getrandom::fill(&mut seed).map_err(|error| anyhow::anyhow!("{error}"))?;
    Ok(derive_member_key(&SecretSeed::from_bytes(seed), server).signing_key())
}

async fn sign_in(
    api: &Api,
    invitation: &Invitation,
    server_key: &PublicKey,
    key: &SigningKey,
) -> anyhow::Result<Session> {
    let mut nonce = [0_u8; 32];
    getrandom::fill(&mut nonce).map_err(|error| anyhow::anyhow!("{error}"))?;
    let client_nonce = BASE64URL_NOPAD.encode(&nonce);
    let challenge: Challenge = api
        .post(
            "/api/v1/auth/challenge",
            json!({ "clientNonce": client_nonce }),
        )
        .await?;
    let context = AuthContext::new(
        invitation.origin.clone(),
        invitation.fingerprint.clone(),
        &challenge.server_nonce,
        &client_nonce,
        challenge.issued_at,
    )?;
    verify_server_proof(server_key, &context, &decode_signature(&challenge.proof)?)
        .context("the server could not prove its key")?;
    api.step("the server proved its key");
    // Nicknames are unique on a server, and every run joins with a new key.
    let public = PublicKey::of(key).to_string();
    let nickname = format!("Protocol client {}", &public[public.len() - 6..]);
    let request = json!({
        "key": public,
        "serverNonce": challenge.server_nonce,
        "signature": encode_signature(&sign_member_auth(key, &context)),
        "join": { "invitation": invitation.code, "nickname": nickname },
    });
    api.post("/api/v1/auth/session", request).await
}

async fn chat_and_reconnect(api: &Api, session: &Session) -> anyhow::Result<()> {
    let (mut socket, ready) = connect(api, &session.token, Value::Null).await?;
    let cursor = ready["cursor"].clone();
    api.step("realtime connected");
    let sent = say(api, "hello from the protocol client").await?;
    expect_message(&mut socket, sent.id).await?;
    api.step("own message arrived in realtime");
    socket.close(None).await?;
    let missed = say(api, "sent while disconnected").await?;
    let (mut socket, ready) = connect(api, &session.token, cursor).await?;
    ensure!(ready["resumed"] == true, "the reconnect did not resume");
    expect_message(&mut socket, missed.id).await?;
    api.step("reconnect resumed and replayed the missed message");
    socket.close(None).await?;
    Ok(())
}

async fn say(api: &Api, content: &str) -> anyhow::Result<Message> {
    api.post("/api/v1/channels/1/messages", json!({ "content": content }))
        .await
}

async fn connect(api: &Api, token: &str, resume: Value) -> anyhow::Result<(Socket, Value)> {
    let url = format!(
        "ws{}/api/v1/realtime",
        api.origin.as_str().trim_start_matches("http")
    );
    let (mut socket, _) = tokio_tungstenite::connect_async(url).await?;
    let mut hello = json!({ "type": "hello", "token": token });
    if !resume.is_null() {
        hello["resume"] = resume;
    }
    socket.send(Frame::text(hello.to_string())).await?;
    let ready = next(&mut socket).await?;
    ensure!(ready["type"] == "ready", "expected ready, got {ready}");
    Ok((socket, ready))
}

/// Reads frames until `messageCreated` for `id`.
async fn expect_message(socket: &mut Socket, id: u64) -> anyhow::Result<()> {
    loop {
        let frame: ServerFrame = serde_json::from_value(next(socket).await?)?;
        if let ServerFrame::MessageCreated { message, .. } = frame
            && message.id == id
        {
            return Ok(());
        }
    }
}

async fn next(socket: &mut Socket) -> anyhow::Result<Value> {
    loop {
        let frame = tokio::time::timeout(Duration::from_secs(5), socket.next())
            .await
            .context("no realtime frame within 5 seconds")?
            .context("the realtime connection closed")??;
        if let Frame::Text(text) = frame {
            return Ok(serde_json::from_str(&text)?);
        }
    }
}

impl Api {
    fn step(&self, description: &str) {
        if !self.quiet {
            println!("ok  {description}");
        }
    }

    async fn get<T: DeserializeOwned>(&self, path: &str) -> anyhow::Result<T> {
        self.send(Method::GET, path, Bytes::new()).await
    }

    async fn post<T: DeserializeOwned>(&self, path: &str, body: Value) -> anyhow::Result<T> {
        self.send(Method::POST, path, Bytes::from(body.to_string()))
            .await
    }

    async fn send<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        body: Bytes,
    ) -> anyhow::Result<T> {
        let mut request = Request::builder()
            .method(method)
            .uri(format!("{}{path}", self.origin))
            .header("content-type", "application/json");
        if let Some(token) = &self.token {
            request = request.header("authorization", format!("Bearer {token}"));
        }
        let response = self.http.request(request.body(Full::new(body))?).await?;
        let status = response.status();
        let bytes = response.into_body().collect().await?.to_bytes();
        if !status.is_success() {
            bail!(
                "{path} returned {status}: {}",
                String::from_utf8_lossy(&bytes)
            );
        }
        Ok(serde_json::from_slice(&bytes)?)
    }
}

//! A proxy in front of LiveKit's signaling that swaps the access token a
//! client sends for another. LiveKit's CLI only joins with tokens it signs
//! itself; behind this proxy it joins with a token PartyCast issued, so the
//! container tests see what LiveKit lets that token do.

use std::net::SocketAddr;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// Request heads larger than this are not HTTP from the CLI.
const MAX_HEAD: usize = 64 * 1024;

pub struct TokenProxy {
    pub url: String,
}

impl TokenProxy {
    /// Forwards every connection to `upstream`, with `token` in place of the
    /// one in the first request's `access_token` query or `Authorization`.
    pub async fn start(upstream: SocketAddr, token: String) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((client, _)) = listener.accept().await {
                let token = token.clone();
                tokio::spawn(async move {
                    // A connection the CLI drops ends here; nothing to report.
                    let _ = forward(client, upstream, &token).await;
                });
            }
        });
        Self { url }
    }
}

async fn forward(mut client: TcpStream, upstream: SocketAddr, token: &str) -> std::io::Result<()> {
    let mut head = Vec::new();
    let mut buffer = [0; 4096];
    let end = loop {
        let read = client.read(&mut buffer).await?;
        if read == 0 || head.len() > MAX_HEAD {
            return Ok(());
        }
        head.extend_from_slice(&buffer[..read]);
        if let Some(end) = head.windows(4).position(|window| window == b"\r\n\r\n") {
            break end + 4;
        }
    };
    let rewritten = swap_token(&String::from_utf8_lossy(&head[..end]), token);
    let mut server = TcpStream::connect(upstream).await?;
    server.write_all(rewritten.as_bytes()).await?;
    server.write_all(&head[end..]).await?;
    tokio::io::copy_bidirectional(&mut client, &mut server).await?;
    Ok(())
}

/// `head` with `token` as its `access_token` parameter and bearer token.
fn swap_token(head: &str, token: &str) -> String {
    let mut lines: Vec<String> = head.split("\r\n").map(str::to_owned).collect();
    if let Some(request) = lines.first_mut()
        && let Some(start) = request.find("access_token=")
    {
        let value = start + "access_token=".len();
        let end = request[value..]
            .find(['&', ' '])
            .map_or(request.len(), |end| value + end);
        request.replace_range(value..end, token);
    }
    for line in &mut lines {
        if line
            .to_ascii_lowercase()
            .starts_with("authorization: bearer ")
        {
            *line = format!("Authorization: Bearer {token}");
        }
    }
    lines.join("\r\n")
}

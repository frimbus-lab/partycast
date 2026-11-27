//! Uploading and fetching pictures over the API, for profile tests.

use axum::body::Body;
use axum::http::header::{CONTENT_TYPE, IF_NONE_MATCH};
use axum::http::{Request, StatusCode};
use serde_json::Value;

use super::{Client, Server};

pub fn upload_request(client: &Client, content_type: &str, body: Body) -> Request<Body> {
    Request::post("/api/v1/avatars")
        .header("authorization", format!("Bearer {}", client.token))
        .header(CONTENT_TYPE, content_type)
        .body(body)
        .unwrap()
}

/// Uploads `bytes` as `image/png` and returns the status and JSON body.
pub async fn upload(server: &Server, client: &Client, bytes: Vec<u8>) -> (StatusCode, Value) {
    let request = upload_request(client, "image/png", Body::from(bytes));
    let (status, _, body) = server.call_bytes(request).await;
    (status, serde_json::from_slice(&body).unwrap_or(Value::Null))
}

/// Uploads `bytes` and returns the digest of the stored picture.
pub async fn uploaded(server: &Server, client: &Client, bytes: Vec<u8>) -> String {
    let (status, body) = upload(server, client, bytes).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["avatar"].as_str().unwrap().to_owned()
}

pub fn get_avatar(client: Option<&Client>, digest: &str, etag: Option<&str>) -> Request<Body> {
    let mut request = Request::get(format!("/api/v1/avatars/{digest}"));
    if let Some(client) = client {
        request = request.header("authorization", format!("Bearer {}", client.token));
    }
    if let Some(etag) = etag {
        request = request.header(IF_NONE_MATCH, etag);
    }
    request.body(Body::empty()).unwrap()
}

/// Where the blob store keeps `digest` (data.md §1).
pub fn blob_path(server: &Server, digest: &str) -> std::path::PathBuf {
    let (first, second) = (&digest[..2], &digest[2..4]);
    server
        .dir
        .path()
        .join(format!("blobs/sha256/{first}/{second}/{digest}"))
}

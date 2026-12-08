//! Uploading pictures (ADR 0010, ADR 0011): what the server takes and stores,
//! how it serves them, and the limits that keep uploads from costing too much.

use axum::body::{Body, Bytes};
use axum::http::Method;
use axum::http::StatusCode;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, ETAG, RETRY_AFTER};
use image::{ImageFormat, Rgb, RgbImage};
use serde_json::json;

use crate::common;

use common::avatars::{blob_path, get_avatar, upload, upload_request, uploaded};
use common::images::{encode, picture};
use common::{Server, error, expected};

#[tokio::test]
async fn an_uploaded_picture_is_stored_square_and_served_for_good() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let (status, uploaded) = upload(&server, &ana, picture(900, 600, ImageFormat::Jpeg)).await;
    assert_eq!(status, StatusCode::CREATED, "{uploaded}");
    assert_eq!(uploaded["size"], 512);
    let digest = uploaded["avatar"].as_str().unwrap();
    assert_eq!(digest.len(), 64);

    let (status, headers, png) = server
        .call_bytes(get_avatar(Some(&ana), digest, None))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[CONTENT_TYPE], "image/png");
    assert_eq!(headers[ETAG], format!("\"{digest}\""));
    let cache = headers[CACHE_CONTROL].to_str().unwrap();
    assert_eq!(cache, "private, max-age=31536000, immutable");
    let stored = image::load_from_memory_with_format(&png, ImageFormat::Png).unwrap();
    assert_eq!((stored.width(), stored.height()), (512, 512));
    assert_eq!(std::fs::read(blob_path(&server, digest)).unwrap(), png);

    let etag = format!("\"{digest}\"");
    let (status, _, body) = server
        .call_bytes(get_avatar(Some(&ana), digest, Some(&etag)))
        .await;
    assert_eq!((status, body.len()), (StatusCode::NOT_MODIFIED, 0));
}

#[tokio::test]
async fn pictures_need_a_session_and_a_known_digest() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let (_, uploaded) = upload(&server, &ana, picture(64, 64, ImageFormat::Png)).await;
    let digest = uploaded["avatar"].as_str().unwrap();
    let (status, _, _) = server.call_bytes(get_avatar(None, digest, None)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    for unknown in [
        "0".repeat(64),
        "../../keys/server.key".into(),
        "AB".into(),
        "%C2%A1%F0%AD%98%91".into(),
    ] {
        let (status, _, _) = server
            .call_bytes(get_avatar(Some(&ana), &unknown, None))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{unknown}");
    }
}

#[tokio::test]
async fn uploads_that_are_not_usable_pictures_are_refused() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let gif = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;".to_vec();
    let cases = [
        (gif, StatusCode::UNSUPPORTED_MEDIA_TYPE),
        (b"\x89PNG\r\n\x1a\nbroken".to_vec(), StatusCode::BAD_REQUEST),
        (vec![0; 6 * 1024 * 1024], StatusCode::PAYLOAD_TOO_LARGE),
    ];
    for (bytes, status) in cases {
        let response = upload(&server, &ana, bytes).await;
        assert_eq!(error(response), expected(status, "invalid_image"));
    }
    let (status, _) = upload(&server, &ana, picture(8, 8, ImageFormat::WebP)).await;
    assert_eq!(status, StatusCode::CREATED);
}

/// A PNG of noise, which does not compress: a picture of 2 to 5 MiB.
fn noise(width: u32, height: u32) -> Vec<u8> {
    let mut state = 0x2545_f491_u32;
    let image = RgbImage::from_fn(width, height, |_, _| {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        let [r, g, b, _] = state.to_le_bytes();
        Rgb([r, g, b])
    });
    encode(&image::DynamicImage::ImageRgb8(image), ImageFormat::Png)
}

#[tokio::test]
async fn takes_pictures_of_up_to_5_mib() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let large = noise(1100, 1100);
    assert!((2 << 20..5 << 20).contains(&large.len()), "{}", large.len());
    let (status, body) = upload(&server, &ana, large).await;
    assert_eq!((status, &body["size"]), (StatusCode::CREATED, &json!(512)));
}

#[tokio::test]
async fn refuses_uploads_not_sent_as_images_or_broken_off() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let png = picture(8, 8, ImageFormat::Png);
    for content_type in ["text/plain", "application/octet-stream"] {
        let request = upload_request(&ana, content_type, Body::from(png.clone()));
        let (status, _, _) = server.call_bytes(request).await;
        assert_eq!(status, StatusCode::UNSUPPORTED_MEDIA_TYPE, "{content_type}");
    }
    let parts: Vec<Result<Bytes, std::io::Error>> = vec![
        Ok(Bytes::from(png[..20].to_vec())),
        Err(std::io::Error::other("connection reset")),
    ];
    let broken = Body::from_stream(futures_util::stream::iter(parts));
    let (status, _, body) = server
        .call_bytes(upload_request(&ana, "image/png", broken))
        .await;
    let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        (status, &body["error"]),
        (StatusCode::BAD_REQUEST, &json!("bad_request"))
    );
}

#[tokio::test]
async fn a_member_may_keep_only_a_few_pictures_unshown_and_upload_only_so_often() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let mut digests = Vec::new();
    for size in 1..=5 {
        digests.push(uploaded(&server, &ana, picture(size, size, ImageFormat::Png)).await);
    }
    let sixth = picture(6, 6, ImageFormat::Png);
    let refused = upload(&server, &ana, sixth.clone()).await;
    assert_eq!(
        error(refused),
        expected(StatusCode::CONFLICT, "too_many_uploads")
    );
    // Showing one frees its place; the five uploads spent the allowance.
    let show = json!({ "avatar": digests[0] });
    server.act(&ana, Method::PATCH, "/me", show).await;
    let limited = upload(&server, &ana, sixth).await;
    assert_eq!(
        error(limited),
        expected(StatusCode::TOO_MANY_REQUESTS, "rate_limited")
    );
}

#[tokio::test]
async fn a_busy_server_asks_to_retry_without_spending_the_allowance() {
    let server = Server::new();
    let ana = server.new_member().create().await;
    let slots = [
        server.state.decodes.reserve().unwrap(),
        server.state.decodes.reserve().unwrap(),
    ];
    for _ in 0..6 {
        let request = upload_request(
            &ana,
            "image/png",
            Body::from(picture(4, 4, ImageFormat::Png)),
        );
        let (status, headers, _) = server.call_bytes(request).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(headers[RETRY_AFTER], "1");
    }
    drop(slots);
    let (status, body) = upload(&server, &ana, picture(4, 4, ImageFormat::Png)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

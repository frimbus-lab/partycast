use std::sync::Arc;

use axum::body::Body;
use axum::http::header::{
    ALLOW, CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, REFERRER_POLICY,
    X_CONTENT_TYPE_OPTIONS, X_FRAME_OPTIONS,
};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use http_body_util::BodyExt;
use rstest::rstest;
use tower::ServiceExt;

use super::policy::{PERMISSIONS_POLICY, content_security_policy};
use super::{Built, WatchPage, files, router};

static PAGE: Built = Built {
    index: b"<!doctype html><title>watch</title>",
    notices: b"Third-party software in the PartyCast watch page",
    assets: &[
        ("index.B3a-xY_1.css", b"main { color: red }"),
        ("index.Ckq0Zz91.js", b"console.log('watch')"),
        ("livekit-stream.D9-s8a7Q.js", b"export {}"),
    ],
};

const CHAT_ONLY: &str = r#"
    origin = "https://amigos.example.com"
    data_dir = "/var/lib/partycast"
    server_name = "Os Amigos"
"#;

const EXTERNAL_LIVEKIT: &str = r#"
    origin = "https://amigos.example.com"
    data_dir = "/var/lib/partycast"
    server_name = "Os Amigos"
    [media]
    voice = true
    [livekit]
    mode = "external"
    url = "http://livekit.internal:7880/"
    api_key = "partycast"
    api_secret = "a-test-secret-that-is-at-least-32-bytes-long" # gitleaks:allow
"#;

fn config(toml: &str) -> crate::Config {
    use figment::providers::{Format, Toml};
    figment::Figment::from(Toml::string(toml))
        .extract()
        .unwrap()
}

#[derive(Debug)]
struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: Vec<u8>,
}

async fn request(files: Option<&'static Built>, method: Method, path: &str) -> Reply {
    let page = Arc::new(WatchPage::with_files(&config(CHAT_ONLY), files));
    let request = Request::builder()
        .method(method)
        .uri(path)
        .body(Body::empty());
    let response = (router::<()>(page).oneshot(request.unwrap()).await).unwrap();
    let (parts, body) = response.into_parts();
    let body = body.collect().await.unwrap().to_bytes().to_vec();
    Reply {
        status: parts.status,
        headers: parts.headers,
        body,
    }
}

async fn get(path: &str) -> Reply {
    request(Some(&PAGE), Method::GET, path).await
}

/// Every response under `/watch` carries these, whatever its status.
fn assert_secured(reply: &Reply) {
    let policy = reply.headers[CONTENT_SECURITY_POLICY].to_str().unwrap();
    assert_eq!(
        policy,
        content_security_policy("https://amigos.example.com", None)
    );
    assert_eq!(reply.headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(reply.headers[REFERRER_POLICY], "no-referrer");
    assert_eq!(reply.headers[X_FRAME_OPTIONS], "DENY");
    let permissions = reply.headers[PERMISSIONS_POLICY].to_str().unwrap();
    for feature in ["camera", "microphone", "display-capture", "geolocation"] {
        assert!(
            permissions.contains(&format!("{feature}=()")),
            "{permissions}"
        );
    }
}

#[rstest]
#[case::bare("/watch")]
#[case::slash("/watch/")]
#[tokio::test]
async fn the_page_is_the_same_for_everyone_and_never_cached(#[case] path: &str) {
    let reply = get(path).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.body, PAGE.index);
    assert_eq!(reply.headers[CONTENT_TYPE], "text/html; charset=utf-8");
    assert_eq!(reply.headers[CACHE_CONTROL], "no-store");
    assert_secured(&reply);
}

#[rstest]
#[case::script("index.Ckq0Zz91.js", "text/javascript; charset=utf-8")]
#[case::chunk("livekit-stream.D9-s8a7Q.js", "text/javascript; charset=utf-8")]
#[case::style("index.B3a-xY_1.css", "text/css; charset=utf-8")]
#[tokio::test]
async fn hashed_assets_are_cached_for_good(#[case] name: &str, #[case] content_type: &str) {
    let reply = get(&format!("/watch/assets/{name}")).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(Some(reply.body.as_slice()), PAGE.asset(name));
    assert_eq!(reply.headers[CONTENT_TYPE], content_type);
    assert_eq!(
        reply.headers[CACHE_CONTROL],
        "public, max-age=31536000, immutable"
    );
    assert_secured(&reply);
}

#[tokio::test]
async fn the_notices_are_plain_text() {
    let reply = get("/watch/third-party-notices.txt").await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.body, PAGE.notices);
    assert_eq!(reply.headers[CONTENT_TYPE], "text/plain; charset=utf-8");
    assert_eq!(reply.headers[CACHE_CONTROL], "no-store");
    assert_secured(&reply);
}

#[rstest]
#[case::unknown_asset("/watch/assets/index.00000000.js")]
#[case::traversal("/watch/assets/../index.html")]
#[case::encoded_traversal("/watch/assets/..%2Findex.html")]
#[case::encoded_slash("/watch/assets/index.Ckq0Zz91.js%2F")]
#[case::nested("/watch/assets/index.Ckq0Zz91.js/more")]
#[case::assets_directory("/watch/assets/")]
#[case::index_by_name("/watch/index.html")]
#[case::code_in_path("/watch/abcdefghijklmnopqrstuvwxyz")]
#[case::dot_files("/watch/.vite/manifest.json")]
#[tokio::test]
async fn other_paths_get_the_not_found_page(#[case] path: &str) {
    let reply = get(path).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND, "{path}");
    assert_eq!(reply.body, files::NOT_FOUND);
    assert_eq!(reply.headers[CONTENT_TYPE], "text/html; charset=utf-8");
    assert_eq!(reply.headers[CACHE_CONTROL], "no-store");
    assert_secured(&reply);
}

#[rstest]
#[case::page("/watch")]
#[case::asset("/watch/assets/index.Ckq0Zz91.js")]
#[tokio::test]
async fn only_get_and_head_are_allowed(#[case] path: &str) {
    let reply = request(Some(&PAGE), Method::POST, path).await;
    assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(reply.headers[ALLOW], "GET, HEAD");
    assert_secured(&reply);
    let head = request(Some(&PAGE), Method::HEAD, path).await;
    assert_eq!(head.status, StatusCode::OK);
    assert_eq!(head.body, b"");
    assert_secured(&head);
}

#[rstest]
#[case::page("/watch", StatusCode::OK)]
#[case::notices("/watch/third-party-notices.txt", StatusCode::NOT_FOUND)]
#[case::asset("/watch/assets/index.Ckq0Zz91.js", StatusCode::NOT_FOUND)]
#[tokio::test]
async fn a_build_without_the_page_says_so(#[case] path: &str, #[case] status: StatusCode) {
    let reply = request(None, Method::GET, path).await;
    assert_eq!(reply.status, status);
    assert_secured(&reply);
    let expected = if status == StatusCode::OK {
        files::PLACEHOLDER
    } else {
        files::NOT_FOUND
    };
    assert_eq!(reply.body, expected);
}

#[test]
fn the_placeholder_says_the_page_is_missing_in_both_languages() {
    let page = String::from_utf8(files::PLACEHOLDER.to_vec()).unwrap();
    assert!(page.contains("does not include the watch page"), "{page}");
    assert!(page.contains("não inclui a página"), "{page}");
    assert!(!page.contains("<script") && !page.contains("<style") && !page.contains("style="));
}

#[test]
fn the_policy_allows_only_this_server() {
    let policy = content_security_policy("https://amigos.example.com", None);
    assert_eq!(
        policy,
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; \
         img-src 'self' data:; connect-src 'self' wss://amigos.example.com; base-uri 'none'; \
         form-action 'none'; frame-ancestors 'none'"
    );
    assert!(!policy.contains("unsafe"), "{policy}");
}

#[test]
fn the_policy_allows_an_external_livekit_in_both_forms() {
    let headers = super::policy::security_headers(&config(EXTERNAL_LIVEKIT));
    let policy = headers[CONTENT_SECURITY_POLICY].to_str().unwrap();
    assert!(
        policy.contains(
            "connect-src 'self' wss://amigos.example.com ws://livekit.internal:7880 \
             http://livekit.internal:7880;"
        ),
        "{policy}"
    );
}

#[rstest]
#[case::loopback("http://localhost:8480", "ws://localhost:8480")]
#[case::secure("https://amigos.example.com", "wss://amigos.example.com")]
fn the_policy_names_the_servers_own_socket(#[case] origin: &str, #[case] socket: &str) {
    let policy = content_security_policy(origin, None);
    assert!(
        policy.contains(&format!("connect-src 'self' {socket};")),
        "{policy}"
    );
}

#[rstest]
#[case::secure("https://media.example.com/rtc", Some("https://media.example.com"))]
#[case::port("http://10.0.0.5:7880", Some("http://10.0.0.5:7880"))]
#[case::query("https://media.example.com?x=1", Some("https://media.example.com"))]
#[case::other_scheme("ftp://media.example.com", None)]
#[case::empty_host("https:///rtc", None)]
#[case::injection("https://a.example.com;script-src", None)]
#[case::list("https://a.example.com,b", None)]
fn only_a_well_formed_livekit_origin_is_allowed(#[case] url: &str, #[case] origin: Option<&str>) {
    let policy = content_security_policy("https://amigos.example.com", Some(url));
    match origin {
        Some(origin) => assert!(policy.contains(&format!(" {origin};")), "{policy}"),
        None => assert!(
            policy.contains("connect-src 'self' wss://amigos.example.com;"),
            "{policy}"
        ),
    }
}

#[rstest]
#[case::html("index.html", "text/html; charset=utf-8")]
#[case::svg("logo.12345678.svg", "image/svg+xml")]
#[case::png("logo.12345678.png", "image/png")]
#[case::font("figtree.12345678.woff2", "font/woff2")]
#[case::other("data.12345678.bin", "application/octet-stream")]
#[case::no_extension("README", "application/octet-stream")]
fn content_types_follow_the_extension(#[case] name: &str, #[case] expected: &str) {
    assert_eq!(files::content_type(name), expected);
}

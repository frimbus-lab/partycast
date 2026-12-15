//! The invitation landing page through the real router.

use axum::body::Body;
use axum::http::header::{
    CACHE_CONTROL, CONTENT_SECURITY_POLICY, REFERRER_POLICY, RETRY_AFTER, VARY,
    X_CONTENT_TYPE_OPTIONS, X_FRAME_OPTIONS,
};
use axum::http::{HeaderMap, Request, StatusCode};
use http_body_util::BodyExt;
use partycast_protocol::Role;
use partycast_server::db::Database;
use partycast_server::{Config, http, keys};
use rstest::rstest;
use tower::ServiceExt;

use crate::common;

use common::Server;

const RELEASES: &str = "https://github.com/frimbus-lab/partycast/releases/latest";

#[derive(Debug)]
struct Page {
    status: StatusCode,
    headers: HeaderMap,
    body: String,
}

async fn get(state: &http::AppState, path: &str, accept_language: Option<&str>) -> Page {
    let mut request = Request::get(path);
    if let Some(languages) = accept_language {
        request = request.header("accept-language", languages);
    }
    let request = request.body(Body::empty()).unwrap();
    let response = http::router(state.clone()).oneshot(request).await.unwrap();
    let (parts, body) = response.into_parts();
    let body = body.collect().await.unwrap().to_bytes();
    Page {
        status: parts.status,
        headers: parts.headers,
        body: String::from_utf8(body.to_vec()).unwrap(),
    }
}

/// A server whose configuration `change` adjusts.
fn server_with(change: impl FnOnce(&mut Config)) -> (tempfile::TempDir, http::AppState) {
    let dir = tempfile::tempdir().unwrap();
    let mut config = common::config(dir.path());
    change(&mut config);
    let key = keys::load_or_create(dir.path()).unwrap();
    let db = Database::open(dir.path()).unwrap();
    let state = http::AppState::new(&config, key, db, None);
    (dir, state)
}

#[tokio::test]
async fn valid_and_invalid_codes_get_the_same_page() {
    let server = Server::new();
    let valid = server.invite(Role::Member, Some(1), None).await;
    let used_up = server.invite(Role::Member, Some(1), None).await;
    let (status, _) = common::Device::new(&server, 9)
        .sign_in(&server, common::join(&used_up, "Ana"))
        .await;
    assert_eq!(status, StatusCode::OK, "the second code is now used up");

    let page = get(&server.state, &format!("/i/{valid}"), None).await;
    assert_eq!(page.status, StatusCode::OK);
    for code in [
        used_up.as_str(),
        &valid.to_ascii_uppercase(),
        "unknown",
        "Z",
        &"Z".repeat(64),
    ] {
        let other = get(&server.state, &format!("/i/{code}"), None).await;
        assert_eq!(other.status, StatusCode::OK);
        assert_eq!(
            other.body, page.body,
            "the page reveals nothing about {code}"
        );
    }
    assert!(!page.body.contains(&valid), "the code is not even echoed");
    assert!(page.body.contains("<h1 id=\"community\">Os Amigos</h1>"));
}

#[rstest]
#[case::too_long(&format!("/i/{}", "a".repeat(65)))]
#[case::hyphen("/i/abc-def")]
#[case::percent_encoded_letter("/i/abc%41")]
#[case::percent_encoded_space("/i/ab%20cd")]
#[case::invalid_utf8("/i/%FF")]
#[case::encoded_slash("/i/abc%2Fdef")]
#[case::deeper_path("/i/abc/extra")]
#[case::trailing_slash("/i/abc/")]
#[case::no_code("/i/")]
#[tokio::test]
async fn malformed_codes_get_a_not_found_page(#[case] path: &str) {
    let server = Server::new();
    let page = get(&server.state, path, None).await;
    assert_eq!(page.status, StatusCode::NOT_FOUND);
    assert_eq!(page.headers["content-type"], "text/html; charset=utf-8");
    assert!(page.body.contains("This isn’t an invitation link"));
    assert_eq!(page.headers[REFERRER_POLICY], "no-referrer");
}

#[tokio::test]
async fn the_not_found_page_is_localised_and_has_no_script() {
    let server = Server::new();
    let portuguese = get(&server.state, "/i/abc-def", Some("pt-BR")).await;
    assert!(portuguese.body.contains("Este não é um link de convite"));
    assert!(
        !portuguese.body.contains("<script"),
        "the not-found page has no script"
    );
}

#[tokio::test]
async fn the_page_is_served_with_strict_headers() {
    let server = Server::new();
    let page = get(&server.state, "/i/mfrggzdfmztwq2lk", None).await;
    let headers = &page.headers;
    assert_eq!(headers["content-type"], "text/html; charset=utf-8");
    let policy = headers[CONTENT_SECURITY_POLICY].to_str().unwrap();
    assert!(policy.starts_with("default-src 'none';"), "{policy}");
    assert!(policy.contains("script-src 'sha256-"), "{policy}");
    assert!(policy.contains("frame-ancestors 'none'"), "{policy}");
    assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(headers[REFERRER_POLICY], "no-referrer");
    assert_eq!(headers[X_FRAME_OPTIONS], "DENY");
    assert_eq!(headers[CACHE_CONTROL], "no-store");
    let vary: Vec<_> = headers.get_all(VARY).iter().collect();
    assert!(
        vary.iter().any(|value| *value == "accept-language"),
        "{vary:?}"
    );

    let missing = get(&server.state, "/i/not-a-code", None).await;
    for name in [
        CONTENT_SECURITY_POLICY,
        X_CONTENT_TYPE_OPTIONS,
        REFERRER_POLICY,
        X_FRAME_OPTIONS,
    ] {
        assert_eq!(missing.headers[&name], page.headers[&name], "{name}");
    }
    assert_eq!(missing.headers[CACHE_CONTROL], "no-store");
}

#[tokio::test]
async fn the_language_follows_accept_language() {
    let server = Server::new();
    let path = "/i/mfrggzdfmztwq2lk";
    let portuguese = get(&server.state, path, Some("pt-BR,pt;q=0.9,en;q=0.8")).await;
    assert!(portuguese.body.contains("<html lang=\"pt-BR\">"));
    assert!(portuguese.body.contains("Abrir no PartyCast"));
    for languages in [None, Some("fr-FR"), Some("en-US, pt;q=0.5")] {
        let english = get(&server.state, path, languages).await;
        assert!(english.body.contains("<html lang=\"en\">"), "{languages:?}");
        assert!(english.body.contains("Open in PartyCast"));
    }
}

/// Every absolute URL in `body`.
fn urls(body: &str) -> Vec<&str> {
    body.match_indices("http")
        .map(|(index, _)| &body[index..])
        .filter(|rest| rest.starts_with("https://") || rest.starts_with("http://"))
        .map(|rest| rest.split(['"', '\'', ' ', '<', ')']).next().unwrap())
        .collect()
}

#[tokio::test]
async fn the_only_external_url_is_the_download_url() {
    let server = Server::new();
    let page = get(&server.state, "/i/abc", None).await;
    let found = urls(&page.body);
    assert_eq!(found, [RELEASES; 3], "one per platform");
    for loader in ["src=", "<link rel=\"stylesheet\"", "@import", "url("] {
        assert!(!page.body.contains(loader), "{loader}");
    }

    let custom = "https://downloads.example.com/partycast?channel=stable&os=all";
    let (_dir, state) = server_with(|config| config.download_url = Some(custom.into()));
    let page = get(&state, "/i/abc", None).await;
    let escaped = custom.replace('&', "&amp;");
    assert_eq!(urls(&page.body), [escaped.as_str(); 3]);
}

#[tokio::test]
async fn the_community_name_is_escaped() {
    let name = "<script>alert('pwned')</script> & \"friends\"";
    let (_dir, state) = server_with(|config| config.server_name = name.into());
    let page = get(&state, "/i/abc", None).await;
    assert!(
        page.body.contains(
            "&lt;script&gt;alert(&#39;pwned&#39;)&lt;/script&gt; &amp; &quot;friends&quot;"
        )
    );
    assert_eq!(
        page.body.matches("<script").count(),
        1,
        "only the page's own"
    );
}

#[tokio::test]
async fn landing_pages_are_rate_limited_per_address() {
    let server = Server::new();
    // A burst of 60, then one more page a second; a slow test run earns a few more.
    let mut pages = 0;
    let limited = loop {
        let page = get(&server.state, "/i/abc", None).await;
        if page.status != StatusCode::OK {
            break page;
        }
        pages += 1;
        assert!(pages < 1000, "never limited");
    };
    assert!(
        pages >= 60,
        "the burst is 60 pages, but only {pages} were served"
    );
    assert_eq!(limited.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(limited.headers.contains_key(RETRY_AFTER));
}

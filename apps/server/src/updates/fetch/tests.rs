use axum::Router;
use axum::http::{HeaderMap, StatusCode as AxumStatus, header};
use axum::response::{IntoResponse, Redirect};
use axum::routing::get;

use super::*;

const QUICK: Limits = Limits {
    timeout: Duration::from_secs(5),
    max_bytes: 1024,
};

/// Serves `router` on a loopback port and returns its base URL.
pub(crate) async fn serve(router: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    format!("http://{address}")
}

pub(crate) fn fetcher() -> Fetcher {
    Fetcher::new().unwrap().allowing_http()
}

async fn echo_agent(headers: HeaderMap) -> String {
    let agent = headers.get(header::USER_AGENT).unwrap().to_str().unwrap();
    let identifying = ["cookie", "authorization", "x-forwarded-for"]
        .iter()
        .any(|name| headers.contains_key(*name));
    format!("{agent} {identifying}")
}

#[tokio::test]
async fn requests_name_only_this_version() {
    let base = serve(Router::new().route("/", get(echo_agent))).await;
    let body = fetcher().get(&base, "text/plain", QUICK).await.unwrap();
    assert_eq!(body, format!("partycast-server/{CURRENT} false"));
}

#[tokio::test]
async fn redirects_are_followed_but_not_forever() {
    let router = Router::new()
        .route("/start", get(|| async { Redirect::to("/middle") }))
        .route("/middle", get(|| async { Redirect::temporary("/end") }))
        .route("/end", get(|| async { "done" }))
        .route("/loop", get(|| async { Redirect::to("/loop") }));
    let base = serve(router).await;
    let fetcher = fetcher();
    let body = fetcher.get(&format!("{base}/start"), "*/*", QUICK).await;
    assert_eq!(body.unwrap(), "done");
    let error = fetcher
        .get(&format!("{base}/loop"), "*/*", QUICK)
        .await
        .unwrap_err();
    assert!(
        error.to_string().contains("redirected more than"),
        "{error:#}"
    );
}

#[tokio::test]
async fn statuses_other_than_ok_are_errors_callers_can_inspect() {
    let router = Router::new().route("/gone", get(|| async { AxumStatus::NOT_FOUND }));
    let base = serve(router).await;
    let error = fetcher()
        .get(&format!("{base}/gone"), "*/*", QUICK)
        .await
        .unwrap_err();
    assert_eq!(
        error.downcast_ref::<HttpStatus>(),
        Some(&HttpStatus(StatusCode::NOT_FOUND))
    );
}

#[tokio::test]
async fn bodies_over_the_limit_are_refused() {
    let router = Router::new().route("/big", get(|| async { "x".repeat(2048).into_response() }));
    let base = serve(router).await;
    let error = fetcher().get(&format!("{base}/big"), "*/*", QUICK).await;
    assert!(error.is_err());
}

#[tokio::test]
async fn a_server_that_never_answers_times_out() {
    let router = Router::new().route("/slow", get(std::future::pending::<String>));
    let base = serve(router).await;
    let limits = Limits {
        timeout: Duration::from_millis(300),
        ..QUICK
    };
    let error = fetcher()
        .get(&format!("{base}/slow"), "*/*", limits)
        .await
        .unwrap_err();
    assert!(error.to_string().contains("did not answer"), "{error:#}");
}

#[tokio::test]
async fn plain_http_is_refused_outside_tests() {
    let error = Fetcher::new()
        .unwrap()
        .get("http://127.0.0.1:9/", "*/*", QUICK)
        .await
        .unwrap_err();
    assert!(error.to_string().contains("only https://"), "{error:#}");
}

#[test]
fn relative_redirects_stay_on_the_same_host() {
    let from: Uri = "https://github.com/a/b".parse().unwrap();
    let location = hyper::header::HeaderValue::from_static("/c?d=1");
    let target = redirect_target(&from, Some(&location)).unwrap();
    assert_eq!(target, "https://github.com/c?d=1");
    let elsewhere = hyper::header::HeaderValue::from_static("https://objects.example/x");
    assert_eq!(
        redirect_target(&from, Some(&elsewhere)).unwrap(),
        "https://objects.example/x"
    );
    assert!(redirect_target(&from, None).is_err());
}

#[test]
fn redirects_never_leave_https() {
    let fetcher = fetcher();
    let from: Uri = "https://github.com/a/b".parse().unwrap();
    let down: Uri = "http://objects.example/x".parse().unwrap();
    let error = fetcher.next_hop(&from, down).unwrap_err();
    assert!(error.to_string().contains("leaves https://"), "{error:#}");
    let up: Uri = "https://objects.example/x".parse().unwrap();
    assert_eq!(fetcher.next_hop(&from, up.clone()).unwrap(), up);
}

#[tokio::test]
async fn every_redirect_target_is_checked() {
    let router = Router::new().route(
        "/start",
        get(|| async { Redirect::to("ftp://objects.example/x") }),
    );
    let base = serve(router).await;
    let error = fetcher()
        .get(&format!("{base}/start"), "*/*", QUICK)
        .await
        .unwrap_err();
    assert!(error.to_string().contains("only https://"), "{error:#}");
}

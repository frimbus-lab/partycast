//! The invitation landing page: what an invitation link `<origin>/i/<code>`
//! shows in a browser (`docs/spec/joining.md` §1). It offers to open the app
//! and to download it.
//!
//! The page never looks the code up, so it cannot tell anyone whether a code
//! is valid: every well-formed code gets the same page, rendered once at
//! start-up. The server fingerprint is in the link's fragment, which browsers
//! do not send; the page's script reads it and builds the app link itself.

mod locale;
mod page;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::header::{
    ACCEPT_LANGUAGE, CACHE_CONTROL, CONTENT_SECURITY_POLICY, REFERRER_POLICY, VARY,
    X_CONTENT_TYPE_OPTIONS, X_FRAME_OPTIONS,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode, Uri};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use self::locale::Locale;
use crate::Config;
use crate::api::ClientIp;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::RateLimited;

/// Where the download buttons lead unless `download_url` is configured.
pub const DEFAULT_DOWNLOAD_URL: &str = "https://github.com/frimbus-lab/partycast/releases/latest";

/// The rendered pages and the headers they are served with.
#[derive(Debug)]
pub struct Landing {
    english: Pages,
    portuguese: Pages,
    headers: HeaderMap,
}

/// The pages of one locale.
#[derive(Debug)]
struct Pages {
    invitation: Bytes,
    not_found: Bytes,
}

impl Landing {
    pub fn new(config: &Config) -> Self {
        let download_url = config.download_url.as_deref();
        let download_url = download_url.unwrap_or(DEFAULT_DOWNLOAD_URL);
        let pages = |locale| {
            let content = page::Content {
                name: &config.server_name,
                download_url,
                locale,
            };
            let render = |template| Bytes::from(page::render(template, &content));
            Pages {
                invitation: render(page::INVITATION),
                not_found: render(page::NOT_FOUND),
            }
        };
        Self {
            english: pages(Locale::En),
            portuguese: pages(Locale::PtBr),
            headers: security_headers(),
        }
    }

    fn pages(&self, locale: Locale) -> &Pages {
        match locale {
            Locale::En => &self.english,
            Locale::PtBr => &self.portuguese,
        }
    }
}

/// Headers for every response on the landing route, errors included. The
/// page loads nothing but its own inline style and script, cannot be framed
/// or cached, and sends no `Referer`, so the code never reaches the download
/// site.
fn security_headers() -> HeaderMap {
    let policy = format!(
        "default-src 'none'; script-src {}; style-src {}; img-src data:; \
         base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        page::csp_hash(page::SCRIPT),
        page::csp_hash(page::STYLE),
    );
    let policy = HeaderValue::try_from(policy).expect("hashes are base64");
    let fixed = HeaderValue::from_static;
    HeaderMap::from_iter([
        (CONTENT_SECURITY_POLICY, policy),
        (X_CONTENT_TYPE_OPTIONS, fixed("nosniff")),
        (REFERRER_POLICY, fixed("no-referrer")),
        (X_FRAME_OPTIONS, fixed("DENY")),
        (CACHE_CONTROL, fixed("no-store")),
        (VARY, fixed("accept-language")),
    ])
}

/// Whether `code` has the form of an invitation code: 1 to 64 ASCII letters
/// and digits.
fn is_code(code: &str) -> bool {
    (1..=64).contains(&code.len()) && code.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

/// The documented route. [`router`] adds the rest of `/i/`.
pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(invitation_page))
}

/// The landing page, and its not-found page for every other path under `/i/`.
pub fn router() -> Router<AppState> {
    let (router, _) = routes().split_for_parts();
    router
        .route("/i/", get(invitation_page))
        .route("/i/{code}/", get(invitation_page))
        .route("/i/{code}/{*rest}", get(invitation_page))
}

/// `{code}` in the landing page's path. It only documents the parameter: the
/// handler checks the path as written, before percent-decoding.
#[derive(Debug, utoipa::IntoParams)]
#[into_params(parameter_in = Path)]
#[expect(dead_code, reason = "documents the path parameter for OpenAPI")]
struct Code {
    /// The invitation code. Valid, unknown and used-up codes get the same page.
    #[param(pattern = "^[A-Za-z0-9]{1,64}$")]
    code: String,
}

/// The page an invitation link opens in a browser: the community name, a
/// button that opens the invitation in the app, and downloads per platform.
/// It is the same for every well-formed code, valid or not, in English or
/// Brazilian Portuguese by `Accept-Language`.
#[utoipa::path(
    get, path = "/i/{code}",
    operation_id = "getInvitationPage", tag = "invitations",
    params(Code),
    responses(
        (status = 200, content_type = "text/html", body = String, headers(
            ("Content-Security-Policy" = String, description = "Only the page's own inline style and script"),
            ("Referrer-Policy" = String, description = "`no-referrer`"),
            ("Cache-Control" = String, description = "`no-store`"),
        )),
        (status = 404, description = "The path is not an invitation link; a page that says so",
            content_type = "text/html", body = String),
        (status = 429, response = RateLimited),
    ),
)]
async fn invitation_page(
    State(state): State<AppState>,
    ClientIp(address): ClientIp,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let landing = &state.landing;
    let accept_language = headers.get(ACCEPT_LANGUAGE);
    let pages = landing.pages(locale::negotiate(
        accept_language.and_then(|value| value.to_str().ok()),
    ));
    // The path as written: axum's path parameters are percent-decoded, and a
    // code such as `abc%41` is malformed.
    let well_formed = uri.path().strip_prefix("/i/").is_some_and(is_code);
    let response = match state.limit(Limit::Landing, Client::address(address)) {
        Err(limited) => limited.into_response(),
        Ok(()) if well_formed => Html(pages.invitation.clone()).into_response(),
        Ok(()) => (StatusCode::NOT_FOUND, Html(pages.not_found.clone())).into_response(),
    };
    (landing.headers.clone(), response).into_response()
}

#[cfg(test)]
mod tests;

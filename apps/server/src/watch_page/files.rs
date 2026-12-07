//! The watch page's files, embedded at compile time by `build.rs`, and what
//! the server sends for each.

use axum::http::HeaderValue;

/// A build of `apps/watch`.
#[derive(Debug)]
pub struct Built {
    /// `index.html`, the page itself.
    pub index: &'static [u8],
    /// The license texts of the npm packages the page bundles.
    pub notices: &'static [u8],
    /// Each file of `assets/` by name, sorted. Every name carries a content
    /// hash.
    pub assets: &'static [(&'static str, &'static [u8])],
}

mod embedded {
    include!(concat!(env!("OUT_DIR"), "/watch_page.rs"));
}

/// The page this binary carries, if it was built with one.
pub fn built() -> Option<&'static Built> {
    embedded::PAGE.as_ref()
}

/// What a build without the page serves at `/watch`.
pub const PLACEHOLDER: &[u8] = include_bytes!("../../web/watch-placeholder.html");
/// What every other path under `/watch/` gets.
pub const NOT_FOUND: &[u8] = include_bytes!("../../web/watch-not-found.html");

impl Built {
    /// The asset named `name`, as written in `/watch/assets/<name>`.
    pub fn asset(&self, name: &str) -> Option<&'static [u8]> {
        let found = self
            .assets
            .binary_search_by(|(asset, _)| (*asset).cmp(name));
        found.ok().map(|at| self.assets[at].1)
    }
}

/// The `Content-Type` of a file named `name`; `build.rs` embeds only kinds
/// listed here and `application/octet-stream` covers anything else.
pub fn content_type(name: &str) -> HeaderValue {
    let extension = name.rsplit_once('.').map_or("", |(_, extension)| extension);
    HeaderValue::from_static(match extension {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    })
}

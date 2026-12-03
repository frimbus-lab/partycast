//! Renders the landing pages from the templates in `apps/server/web`, with
//! their style and script inline so each page is a single, self-contained
//! response.

use std::borrow::Cow;

use data_encoding::BASE64;
use sha2::{Digest, Sha256};

use super::locale::Locale;

/// The pages have `{{key}}` placeholders. Biome skips them (`biome.json`)
/// because the placeholders inside `<style>` and `<script>` are not CSS or
/// JavaScript.
///
/// The invitation page.
pub const INVITATION: &str = include_str!("../../web/landing.html");
/// The page for a path that is not an invitation link.
pub const NOT_FOUND: &str = include_str!("../../web/not-found.html");
/// Inlined into the page and allowed by hash in its Content Security Policy.
pub const STYLE: &str = include_str!("../../web/landing.css");
/// Inlined into the page and allowed by hash in its Content Security Policy.
pub const SCRIPT: &str = include_str!("../../web/landing.js");

/// What a landing page shows. None of it depends on the invitation code, so
/// every well-formed code gets the same page.
#[derive(Debug, Clone, Copy)]
pub struct Content<'a> {
    /// The community name, from the server configuration.
    pub name: &'a str,
    /// Where the download buttons lead.
    pub download_url: &'a str,
    pub locale: Locale,
    /// Whether the page is for a recovery link rather than an invitation:
    /// its texts say so where they differ.
    pub recovery: bool,
}

/// `template` filled in for `content`.
///
/// # Panics
/// If the template names a text the locale lacks; the tests render every
/// template in every locale.
pub fn render(template: &str, content: &Content<'_>) -> String {
    fill(template, |key| match key {
        "style" => Cow::Borrowed(STYLE),
        "script" => Cow::Borrowed(SCRIPT),
        "lang" => Cow::Borrowed(content.locale.tag()),
        "name" => escape(content.name),
        "download" => escape(content.download_url),
        key => escape(text(content, key)),
    })
}

/// The text for `key`: a recovery page's own where it has one.
fn text(content: &Content<'_>, key: &str) -> &'static str {
    let locale = content.locale;
    let own = (content.recovery)
        .then(|| locale.text(&format!("recovery_{key}")))
        .flatten();
    own.or_else(|| locale.text(key))
        .unwrap_or_else(|| panic!("no `{key}` text in {locale:?}"))
}

/// A CSP source expression that allows exactly `source` inline.
pub fn csp_hash(source: &str) -> String {
    format!("'sha256-{}'", BASE64.encode(&Sha256::digest(source)))
}

/// `template` with each `{{key}}` replaced by `value(key)`.
fn fill<'a>(template: &str, value: impl Fn(&str) -> Cow<'a, str>) -> String {
    let mut page = String::with_capacity(template.len() + STYLE.len() + SCRIPT.len());
    let mut rest = template;
    while let Some((before, after)) = rest.split_once("{{") {
        let (key, after) = after
            .split_once("}}")
            .expect("every placeholder in the template is closed");
        page.push_str(before);
        page.push_str(&value(key));
        rest = after;
    }
    page.push_str(rest);
    page
}

/// `text` safe to place in HTML text or in a quoted attribute value.
pub fn escape(text: &str) -> Cow<'_, str> {
    if !text.contains(['&', '<', '>', '"', '\'']) {
        return Cow::Borrowed(text);
    }
    let mut escaped = String::with_capacity(text.len() + 16);
    for character in text.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&#39;"),
            other => escaped.push(other),
        }
    }
    Cow::Owned(escaped)
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod properties;

//! The escaping that keeps the community name inert, over arbitrary text.

use proptest::prelude::*;

use super::escape;
use super::tests::page;
use crate::landing::locale::Locale;

/// Reverses [`escape`]; only for checking it loses nothing.
fn unescape(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

proptest! {
    #[test]
    fn escaped_text_has_no_markup_and_loses_nothing(text in any::<String>()) {
        let escaped = escape(&text);
        prop_assert!(!escaped.contains(['<', '>', '"', '\'']));
        for (index, _) in escaped.match_indices('&') {
            let entity = &escaped[index..];
            prop_assert!(
                ["&amp;", "&lt;", "&gt;", "&quot;", "&#39;"]
                    .iter()
                    .any(|known| entity.starts_with(known)),
                "bare & in {escaped:?}"
            );
        }
        prop_assert_eq!(unescape(&escaped), text);
    }

    #[test]
    fn any_community_name_appears_only_escaped(name in any::<String>()) {
        let html = page(&name, Locale::En);
        let heading = format!("<h1 id=\"community\">{}</h1>", escape(&name));
        prop_assert!(html.contains(&heading));
    }
}

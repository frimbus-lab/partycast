use super::{Content, INVITATION, Locale, NOT_FOUND, SCRIPT, STYLE, csp_hash, render};

pub(super) fn page(name: &str, locale: Locale) -> String {
    render(INVITATION, &content(name, locale))
}

fn content(name: &str, locale: Locale) -> Content<'_> {
    Content {
        name,
        download_url: "https://example.com/get?a=1&b=2",
        locale,
        recovery: false,
    }
}

#[test]
fn markup_in_the_community_name_is_escaped() {
    let html = page(r#"<img src=x onerror="alert('&')">"#, Locale::En);
    assert!(html.contains(
        "<h1 id=\"community\">&lt;img src=x onerror=&quot;alert(&#39;&amp;&#39;)&quot;&gt;</h1>"
    ));
    assert!(!html.contains("<img"));
    assert!(html.contains("href=\"https://example.com/get?a=1&amp;b=2\""));
}

#[test]
fn every_locale_renders_every_placeholder() {
    for template in [INVITATION, NOT_FOUND] {
        for locale in Locale::ALL {
            let html = render(template, &content("Os Amigos", locale)).replace(SCRIPT, "");
            assert!(!html.contains("{{"), "{locale:?}");
            assert!(html.contains(&format!("<html lang=\"{}\">", locale.tag())));
        }
    }
}

#[test]
fn recovery_pages_say_they_recover_a_membership() {
    for locale in Locale::ALL {
        let invitation = page("Os Amigos", locale);
        let recovery = render(
            INVITATION,
            &Content {
                recovery: true,
                ..content("Os Amigos", locale)
            },
        );
        assert_ne!(invitation, recovery, "{locale:?}");
        assert!(!recovery.replace(SCRIPT, "").contains("{{"), "{locale:?}");
    }
}

#[test]
fn the_style_and_script_cannot_close_their_elements() {
    assert!(!STYLE.contains("</"));
    assert!(!SCRIPT.to_ascii_lowercase().contains("</script"));
    assert_eq!(INVITATION.matches("{{script}}").count(), 1);
    assert_eq!(NOT_FOUND.matches("{{script}}").count(), 0);
    for template in [INVITATION, NOT_FOUND] {
        assert_eq!(template.matches("{{style}}").count(), 1);
    }
}

#[test]
fn inlined_files_have_unix_line_endings() {
    // Their hashes are in the Content Security Policy; a CRLF checkout
    // must not change their bytes (`.gitattributes`).
    assert!(!STYLE.contains('\r') && !SCRIPT.contains('\r'));
}

#[test]
fn hashes_are_csp_sha256_sources() {
    // `echo -n "" | openssl dgst -sha256 -binary | base64`
    assert_eq!(
        csp_hash(""),
        "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='" // gitleaks:allow
    );
}

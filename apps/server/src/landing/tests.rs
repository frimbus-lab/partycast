use axum::http::header::{
    CACHE_CONTROL, CONTENT_SECURITY_POLICY, REFERRER_POLICY, VARY, X_CONTENT_TYPE_OPTIONS,
    X_FRAME_OPTIONS,
};

use rstest::rstest;

use super::{is_code, page, security_headers};

#[rstest]
#[case::one_letter("a", true)]
#[case::generated("mfrggzdfmztwq2lk", true)]
#[case::upper_case("MFRGG2", true)]
#[case::longest(&"z".repeat(64), true)]
#[case::empty("", false)]
#[case::too_long(&"a".repeat(65), false)]
#[case::hyphen("abc-def", false)]
#[case::underscore("abc_def", false)]
#[case::dot("abc.def", false)]
#[case::space("ab cd", false)]
#[case::non_ascii("ação", false)]
#[case::percent_encoded("abc%20", false)]
fn codes_are_one_to_sixty_four_ascii_letters_and_digits(#[case] code: &str, #[case] valid: bool) {
    assert_eq!(is_code(code), valid);
}

#[test]
fn every_security_header_is_set() {
    let headers = security_headers();
    let policy = headers[CONTENT_SECURITY_POLICY].to_str().unwrap();
    assert!(policy.starts_with("default-src 'none';"), "{policy}");
    for directive in [
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "form-action 'none'",
    ] {
        assert!(policy.contains(directive), "{policy}");
    }
    let script = format!("script-src {};", page::csp_hash(page::SCRIPT));
    let style = format!("style-src {};", page::csp_hash(page::STYLE));
    assert!(
        policy.contains(&script) && policy.contains(&style),
        "{policy}"
    );
    assert!(!policy.contains("unsafe"), "{policy}");
    assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(headers[REFERRER_POLICY], "no-referrer");
    assert_eq!(headers[X_FRAME_OPTIONS], "DENY");
    assert_eq!(headers[CACHE_CONTROL], "no-store");
    assert_eq!(headers[VARY], "accept-language");
}

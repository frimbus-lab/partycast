use proptest::prelude::*;

use super::*;

#[test]
fn keeps_ordinary_names() {
    assert_eq!(sanitize("photo.png"), "photo.png");
    assert_eq!(sanitize("relatório final.pdf"), "relatório final.pdf");
}

#[test]
fn path_traversal_leaves_only_the_last_segment() {
    assert_eq!(sanitize("../../etc/passwd"), "passwd");
    assert_eq!(sanitize("..\\..\\Windows\\win.ini"), "win.ini");
    assert_eq!(sanitize("/"), FALLBACK);
    assert_eq!(sanitize(".."), FALLBACK);
    assert_eq!(sanitize(""), FALLBACK);
}

#[test]
fn hides_nothing_and_reserves_nothing() {
    // U+202E would show "gnp.exe" as "exe.png".
    assert_eq!(sanitize("invoice\u{202e}gnp.exe"), "invoicegnp.exe");
    assert_eq!(sanitize("a\u{0}b\u{7}c\nd"), "abcd");
    assert_eq!(sanitize("what?<is>:this*"), "what__is__this_");
    assert_eq!(sanitize("CON"), "_CON");
    assert_eq!(sanitize("nul.txt"), "_nul.txt");
    assert_eq!(sanitize("console.txt"), "console.txt");
    assert_eq!(sanitize(" . trailing. . "), "trailing");
}

proptest! {
    /// Chat §10: a kept name is 1 to 128 characters with no separator,
    /// control or reserved character, and no dot or space at either end.
    #[test]
    fn kept_names_follow_the_rule(name in any::<String>()) {
        let kept = sanitize(&name);
        let count = kept.chars().count();
        prop_assert!((1..=MAX_NAME).contains(&count), "{kept:?}");
        prop_assert!(!kept.chars().any(|c| "/\\<>:\"|?*".contains(c) || is_invisible(c)));
        prop_assert_eq!(trim(&kept), kept.as_str());
        prop_assert!(!is_device(&kept));
    }

    /// Sanitizing twice changes nothing, so clients agree with the server.
    #[test]
    fn sanitizing_is_stable(name in any::<String>()) {
        let once = sanitize(&name);
        prop_assert_eq!(sanitize(&once), once.clone());
    }
}

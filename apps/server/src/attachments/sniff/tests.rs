use proptest::prelude::*;

use super::*;

fn of(bytes: &[u8]) -> &'static str {
    let mut text = TextCheck::default();
    text.feed(bytes);
    media_type(&bytes[..bytes.len().min(HEAD)], &text)
}

#[test]
fn signatures_name_their_types() {
    let cases: [(&[u8], &str); 14] = [
        (b"\x89PNG\r\n\x1a\nrest", "image/png"),
        (&[0xff, 0xd8, 0xff, 0xe0], "image/jpeg"),
        (b"GIF89a\x01\x00", "image/gif"),
        (b"RIFF\0\0\0\0WEBPVP8 ", "image/webp"),
        (b"RIFF\0\0\0\0WAVEfmt ", "audio/wav"),
        (b"%PDF-1.7\n", "application/pdf"),
        (b"PK\x03\x04\x14\0", "application/zip"),
        (&[0x1f, 0x8b, 8, 0], "application/gzip"),
        (b"\0\0\0\x18ftypqt  ", "video/quicktime"),
        (b"\0\0\0\x18ftypisom", "video/mp4"),
        (b"\x1a\x45\xdf\xa3\x9f\x42\x82\x84webm", "video/webm"),
        (b"OggS\0\x02", "audio/ogg"),
        (b"ID3\x04\0", "audio/mpeg"),
        (&[0xff, 0xfb, 0x90, 0x64], "audio/mpeg"),
    ];
    for (bytes, expected) in cases {
        assert_eq!(of(bytes), expected, "{bytes:?}");
    }
}

#[test]
fn markup_is_never_text_or_an_image() {
    for markup in [
        &b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"[..],
        b"  \n<!DOCTYPE html><script>alert(1)</script>",
        b"\xef\xbb\xbf<html>",
        b"<?xml version='1.0'?><svg/>",
    ] {
        assert_eq!(of(markup), OCTET_STREAM);
    }
}

#[test]
fn a_declared_type_cannot_survive_bytes_that_contradict_it() {
    // An "image" whose bytes are HTML; a "PNG" with one byte wrong.
    assert_eq!(of(b"<html><body>not a png</body></html>"), OCTET_STREAM);
    assert_eq!(of(b"\x89PNH\r\n\x1a\n"), OCTET_STREAM);
}

#[test]
fn text_is_utf_8_without_nul_even_split_between_chunks() {
    assert_eq!(of("olá, mundo\n".as_bytes()), TEXT);
    assert_eq!(of(b"a\0b"), OCTET_STREAM);
    assert_eq!(of(b"\xff\xfe"), OCTET_STREAM);
    let mut text = TextCheck::default();
    let bytes = "ação".as_bytes();
    text.feed(&bytes[..2]);
    text.feed(&bytes[2..]);
    assert!(text.is_text());
    let mut cut = TextCheck::default();
    cut.feed(&bytes[..2]);
    assert!(!cut.is_text(), "a character cut off at the end is not text");
}

proptest! {
    /// Chat §10: the type depends on the bytes only, however they arrive.
    #[test]
    fn chunking_never_changes_the_type(bytes in prop::collection::vec(any::<u8>(), 0..200), cut in 0usize..200) {
        let cut = cut.min(bytes.len());
        let mut whole = TextCheck::default();
        whole.feed(&bytes);
        let mut split = TextCheck::default();
        split.feed(&bytes[..cut]);
        split.feed(&bytes[cut..]);
        prop_assert_eq!(whole.is_text(), split.is_text());
    }

    /// Chat §10: nothing that begins with `<` is served as text or an image.
    #[test]
    fn nothing_beginning_with_markup_is_inline(rest in ".{0,80}", space in "[ \t\n]{0,4}") {
        let bytes = format!("{space}<{rest}");
        let found = of(bytes.as_bytes());
        prop_assert_eq!(found, OCTET_STREAM);
    }

    /// Chat §10: valid UTF-8 without NUL that does not start with `<` is text.
    #[test]
    fn plain_words_are_text(words in "[a-zA-Z0-9 .,!?\n\u{e0}-\u{ff}]{1,80}") {
        prop_assume!(signature(words.as_bytes()).is_none());
        prop_assert_eq!(of(words.as_bytes()), TEXT);
    }
}

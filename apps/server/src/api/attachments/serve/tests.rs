use axum::http::HeaderMap;
use axum::http::header::RANGE;
use partycast_protocol::Attachment;
use proptest::prelude::*;

use super::*;

fn with_range(value: &str) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(RANGE, value.parse().unwrap());
    headers
}

fn file(name: &str, media_type: &str, width: Option<u32>) -> Attachment {
    Attachment {
        id: 1,
        name: name.into(),
        media_type: media_type.into(),
        size: 10,
        width,
        height: width,
    }
}

/// `Range` headers on a file of 100 bytes, and what they ask for.
const RANGES: [(&str, Ranged); 8] = [
    ("bytes=0-9", Ranged::Part(0, 9)),
    ("bytes=90-", Ranged::Part(90, 99)),
    ("bytes=-10", Ranged::Part(90, 99)),
    ("bytes=50-500", Ranged::Part(50, 99)),
    ("bytes=100-", Ranged::Unsatisfiable),
    ("bytes=0-1,5-6", Ranged::Whole),
    ("lines=1-2", Ranged::Whole),
    ("bytes=9-3", Ranged::Whole),
];

#[test]
fn single_ranges_are_parsed_and_others_ignored() {
    assert_eq!(requested_range(&HeaderMap::new(), 100), Ranged::Whole);
    assert_eq!(
        requested_range(&with_range("bytes=-1"), 0),
        Ranged::Unsatisfiable
    );
    for (spec, expected) in RANGES {
        assert_eq!(requested_range(&with_range(spec), 100), expected, "{spec}");
    }
}

#[test]
fn only_sized_images_are_inline() {
    assert_eq!(disposition(&file("a.png", "image/png", Some(4))), "inline");
    let unsized_image = file("a.png", "image/png", None);
    assert!(disposition(&unsized_image).starts_with("attachment;"));
    assert_eq!(served_type(&unsized_image), "application/octet-stream");
    let svg = file("x.svg", "application/octet-stream", None);
    assert_eq!(
        disposition(&svg),
        "attachment; filename=\"x.svg\"; filename*=UTF-8''x.svg"
    );
    assert_eq!(
        served_type(&file("a.txt", "text/plain", None)),
        "text/plain; charset=utf-8"
    );
}

#[test]
fn names_are_quoted_safely() {
    let name = file("relatório \"final\".pdf", "application/pdf", None);
    assert_eq!(
        disposition(&name),
        "attachment; filename=\"relat_rio _final_.pdf\"; \
         filename*=UTF-8''relat%C3%B3rio%20%22final%22.pdf"
    );
}

proptest! {
    /// Chat §10: a range served is always inside the file.
    #[test]
    fn served_ranges_stay_inside_the_file(size in 0u64..1000, spec in "bytes=[0-9]{0,4}-[0-9]{0,4}") {
        if let Ranged::Part(start, end) = requested_range(&with_range(&spec), size) {
            prop_assert!(start <= end && end < size);
        }
    }

    /// Chat §10: any name makes a valid header value.
    #[test]
    fn every_name_makes_a_header(name in any::<String>()) {
        let attachment = file(&crate::attachments::names::sanitize(&name), "application/zip", None);
        prop_assert!(HeaderValue::try_from(disposition(&attachment)).is_ok());
    }
}

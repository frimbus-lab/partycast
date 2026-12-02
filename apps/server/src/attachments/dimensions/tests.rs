use std::io::Cursor;

use image::{ImageFormat, RgbaImage};
use proptest::prelude::*;

use super::*;

fn encoded(width: u32, height: u32, format: ImageFormat) -> Vec<u8> {
    let mut bytes = Vec::new();
    let image = image::DynamicImage::ImageRgba8(RgbaImage::new(width, height));
    let image = if format == ImageFormat::Jpeg {
        image::DynamicImage::ImageRgb8(image.to_rgb8())
    } else {
        image
    };
    image
        .write_to(&mut Cursor::new(&mut bytes), format)
        .unwrap();
    bytes
}

fn size(bytes: &[u8], media_type: &str) -> Option<(u32, u32)> {
    read(&mut Cursor::new(bytes), media_type).unwrap()
}

#[test]
fn reads_gif_and_extended_webp_headers() {
    let gif = b"GIF89a\x40\x01\xf0\x00\x00\x00\x00;";
    assert_eq!(size(gif, "image/gif"), Some((320, 240)));
    let mut vp8x = b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0".to_vec();
    vp8x.extend_from_slice(&[0x3f, 0x01, 0x00, 0xef, 0x00, 0x00]);
    assert_eq!(size(&vp8x, "image/webp"), Some((320, 240)));
}

#[test]
fn malformed_or_huge_headers_give_no_size() {
    assert_eq!(size(b"\x89PNG\r\n\x1a\n", "image/png"), None);
    let mut huge = encoded(1, 1, ImageFormat::Png);
    huge[16..20].copy_from_slice(&100_000u32.to_be_bytes());
    assert_eq!(size(&huge, "image/png"), None);
    let mut zero = encoded(1, 1, ImageFormat::Png);
    zero[20..24].copy_from_slice(&0u32.to_be_bytes());
    assert_eq!(size(&zero, "image/png"), None);
    assert_eq!(size(&[0xff, 0xd8, 0xff, 0xe0, 0, 0], "image/jpeg"), None);
    assert_eq!(size(&[0xff, 0xd8, 0xff], "image/jpeg"), None);
    assert_eq!(size(b"%PDF-1.7", "application/pdf"), None);
}

#[test]
fn endless_empty_jpeg_segments_stop() {
    let mut bytes = vec![0xff, 0xd8];
    for _ in 0..2000 {
        bytes.extend_from_slice(&[0xff, 0xe1, 0x00, 0x02]);
    }
    assert_eq!(size(&bytes, "image/jpeg"), None);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(24))]

    /// Chat §10: the dimensions reported are the image's own.
    #[test]
    fn reads_the_size_encoders_write(
        width in 1u32..300,
        height in 1u32..300,
        format in prop::sample::select(vec![ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::WebP]),
    ) {
        let media_type = format.to_mime_type();
        prop_assert_eq!(size(&encoded(width, height, format), media_type), Some((width, height)));
    }
}

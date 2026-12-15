use image::{ImageEncoder, Rgba};

use super::*;

#[path = "../../tests/suite/common/images.rs"]
mod images;

use images::{jpeg_claiming, jpeg_with_orientation, png_claiming, webp_claiming};

fn encoded(width: u32, height: u32, format: ImageFormat) -> Vec<u8> {
    images::picture(width, height, format)
}

fn decoded(png: &[u8]) -> DynamicImage {
    image::load_from_memory_with_format(png, ImageFormat::Png).unwrap()
}

#[test]
fn takes_png_jpeg_and_webp_and_stores_a_square_png() {
    for format in [ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::WebP] {
        let avatar = process(&encoded(300, 200, format)).unwrap();
        assert_eq!(avatar.size, 200, "{format:?}");
        assert!(avatar.png.starts_with(b"\x89PNG"));
        let image = decoded(&avatar.png);
        assert_eq!((image.width(), image.height()), (200, 200));
    }
}

#[test]
fn crops_the_centre_and_scales_large_pictures_down() {
    let avatar = process(&encoded(1600, 1000, ImageFormat::Png)).unwrap();
    assert_eq!(avatar.size, AVATAR_SIZE);
    let image = decoded(&avatar.png).to_rgba8();
    // The centre square of a half-red, half-blue picture is still half and half.
    assert_eq!(image.get_pixel(10, 256)[0], 255);
    assert_eq!(image.get_pixel(500, 256)[2], 255);
}

#[test]
fn keeps_no_metadata_or_trailing_bytes() {
    let mut png = Vec::new();
    let mut encoder = image::codecs::png::PngEncoder::new(&mut png);
    encoder
        .set_exif_metadata(b"Exif\0\0GPS 48.8584 N 2.2945 E".to_vec())
        .unwrap();
    encoder
        .write_image(&[9; 4 * 16], 4, 4, image::ExtendedColorType::Rgba8)
        .unwrap();
    png.extend_from_slice(b"trailing secrets");
    let avatar = process(&png).unwrap();
    let text = String::from_utf8_lossy(&avatar.png);
    assert!(!text.contains("GPS") && !text.contains("trailing") && !text.contains("eXIf"));
}

#[test]
fn refuses_other_formats_by_their_magic_bytes() {
    let gif = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;".to_vec();
    let svg = br#"<svg xmlns="http://www.w3.org/2000/svg"/>"#.to_vec();
    let bmp = b"BM\x3a\x00\x00\x00\x00\x00\x00\x00\x36\x00\x00\x00".to_vec();
    for bytes in [gif, svg, bmp, Vec::new()] {
        assert_eq!(process(&bytes), Err(Refusal::Unsupported));
    }
}

#[test]
fn refuses_broken_and_truncated_images() {
    let png = encoded(64, 64, ImageFormat::Png);
    assert_eq!(process(&png[..png.len() / 2]), Err(Refusal::Invalid));
    let mut jpeg = b"\xff\xd8\xff".to_vec();
    jpeg.extend_from_slice(&[0; 32]);
    assert_eq!(process(&jpeg), Err(Refusal::Invalid));
}

#[test]
fn refuses_too_many_bytes_before_decoding() {
    let mut bytes = encoded(8, 8, ImageFormat::Png);
    bytes.resize(MAX_UPLOAD_BYTES + 1, 0);
    assert_eq!(process(&bytes), Err(Refusal::TooLarge));
}

#[test]
fn refuses_images_with_too_many_pixels_from_their_header() {
    for bomb in [
        png_claiming(100_000, 100_000, 8),
        png_claiming(MAX_SIDE + 1, 1, 8),
        png_claiming(4096, 4096, 16),
        jpeg_claiming(60_000, 60_000),
        jpeg_claiming(1, 2049),
    ] {
        assert_eq!(process(&bomb), Err(Refusal::TooLarge));
    }
    // The WebP decoder finds the claim inconsistent with the image data
    // before allocating anything.
    assert_eq!(
        process(&webp_claiming(16_384, 16_384)),
        Err(Refusal::Invalid)
    );
    assert_eq!(process(&png_claiming(0, 10, 8)), Err(Refusal::Invalid));
}

#[test]
fn takes_16_bit_pictures_and_the_largest_side() {
    let image = image::ImageBuffer::from_pixel(300, 200, Rgba([60_000_u16, 0, 0, 65_535]));
    let deep = images::encode(&DynamicImage::ImageRgba16(image), ImageFormat::Png);
    assert_eq!(process(&deep).map(|avatar| avatar.size), Ok(200));
    let widest = encoded(MAX_SIDE, 16, ImageFormat::Jpeg);
    assert_eq!(process(&widest).map(|avatar| avatar.size), Ok(16));
}

#[test]
fn turns_a_picture_upright_as_its_exif_orientation_says() {
    // Taken turned: left half red, right half blue. Turned a quarter clockwise
    // to stand upright, red is on top.
    let avatar = process(&jpeg_with_orientation(64, 64, 6)).unwrap();
    let image = decoded(&avatar.png).to_rgba8();
    let (top, bottom) = (image.get_pixel(32, 4), image.get_pixel(32, 60));
    assert!(top[0] > 200 && top[2] < 60, "{top:?}");
    assert!(bottom[2] > 200 && bottom[0] < 60, "{bottom:?}");
    let plain = decoded(&process(&jpeg_with_orientation(64, 64, 1)).unwrap().png).to_rgba8();
    assert!(plain.get_pixel(4, 32)[0] > 200);
}

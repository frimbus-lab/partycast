//! Pictures for tests: encoded with the `image` crate, or with a header that
//! claims more than the bytes hold. The server's unit tests include this file
//! too (`src/avatars/tests.rs`).

use std::io::Cursor;

use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};

/// A `width` × `height` picture in `format`, its left half red and its right
/// half blue.
pub fn picture(width: u32, height: u32, format: ImageFormat) -> Vec<u8> {
    let image = RgbaImage::from_fn(width, height, |x, _| {
        if x < width / 2 {
            Rgba([255, 0, 0, 255])
        } else {
            Rgba([0, 0, 255, 255])
        }
    });
    encode(&DynamicImage::ImageRgba8(image), format)
}

/// `image` in `format`; JPEG has no alpha channel, so it gets RGB.
pub fn encode(image: &DynamicImage, format: ImageFormat) -> Vec<u8> {
    let image = if format == ImageFormat::Jpeg {
        DynamicImage::ImageRgb8(image.to_rgb8())
    } else {
        image.clone()
    };
    let mut bytes = Vec::new();
    image
        .write_to(&mut Cursor::new(&mut bytes), format)
        .unwrap();
    bytes
}

/// A PNG whose header claims `width` × `height` of RGBA at `bit_depth` bits a
/// channel, without pixels: a decompression bomb, if anything decoded it.
pub fn png_claiming(width: u32, height: u32, bit_depth: u8) -> Vec<u8> {
    let mut ihdr = b"IHDR".to_vec();
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[bit_depth, 6, 0, 0, 0]);
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    png.extend_from_slice(&13u32.to_be_bytes());
    png.extend_from_slice(&ihdr);
    png.extend_from_slice(&crc32fast::hash(&ihdr).to_be_bytes());
    png
}

/// A real JPEG whose start-of-frame segment is changed to claim
/// `width` × `height`.
pub fn jpeg_claiming(width: u16, height: u16) -> Vec<u8> {
    let mut jpeg = picture(16, 16, ImageFormat::Jpeg);
    let frame = jpeg
        .windows(2)
        .position(|marker| marker == [0xff, 0xc0])
        .expect("a baseline JPEG has a start of frame");
    jpeg[frame + 5..frame + 7].copy_from_slice(&height.to_be_bytes());
    jpeg[frame + 7..frame + 9].copy_from_slice(&width.to_be_bytes());
    jpeg
}

/// A real lossless WebP whose header is changed to claim `width` × `height`
/// (each at most 16384).
pub fn webp_claiming(width: u32, height: u32) -> Vec<u8> {
    let mut webp = picture(16, 16, ImageFormat::WebP);
    assert_eq!(&webp[12..16], b"VP8L", "the encoder writes lossless WebP");
    let bits = u32::from_le_bytes(webp[21..25].try_into().unwrap());
    let size = (width - 1) | ((height - 1) << 14);
    webp[21..25].copy_from_slice(&((bits & !0x0fff_ffff) | size).to_le_bytes());
    webp
}

/// A baseline JPEG of `picture(width, height)` with an EXIF orientation:
/// 6 means the camera was turned, and the picture must be turned a quarter
/// clockwise to stand upright.
pub fn jpeg_with_orientation(width: u32, height: u32, orientation: u16) -> Vec<u8> {
    let jpeg = picture(width, height, ImageFormat::Jpeg);
    // A big-endian TIFF header and one IFD entry: Orientation (0x0112), SHORT.
    let mut exif = b"Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01".to_vec();
    exif.extend_from_slice(&orientation.to_be_bytes());
    exif.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
    let length = u16::try_from(exif.len() + 2).unwrap();
    let mut out = jpeg[..2].to_vec();
    out.extend_from_slice(&[0xff, 0xe1]);
    out.extend_from_slice(&length.to_be_bytes());
    out.extend_from_slice(&exif);
    out.extend_from_slice(&jpeg[2..]);
    out
}

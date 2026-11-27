//! Profile pictures (ADR 0010, ADR 0011). An upload is treated as hostile: it
//! must be small, its magic bytes must say PNG, JPEG or WebP, and it is
//! decoded within fixed pixel and memory limits. What is stored is never the
//! upload itself but a fresh PNG of its pixels, cropped to a square and scaled
//! to at most [`AVATAR_SIZE`], so no metadata (GPS positions, comments, colour
//! profiles) and no trailing data survive.

use std::io::Cursor;

use image::imageops::{self, FilterType};
use image::{
    DynamicImage, GenericImageView, ImageDecoder, ImageError, ImageFormat, ImageReader, Limits,
    RgbaImage,
};

/// Uploads larger than this are refused before decoding.
pub const MAX_UPLOAD_BYTES: usize = 5 * 1024 * 1024;
/// Neither side of an upload may be larger.
pub const MAX_SIDE: u32 = 2048;
/// What the decoder itself may allocate: a [`MAX_SIDE`]² image of 16-bit
/// RGBA (32 MiB) and its working buffers. Turning the picture upright may
/// copy it once more, and scaling takes a 32-bit float buffer of up to
/// 16 MiB, so a decode peaks near `decodes::DECODE_BUDGET_MIB`.
const MAX_DECODE_BYTES: u64 = 48 * 1024 * 1024;
/// Stored avatars are square, at most this many pixels a side.
pub const AVATAR_SIZE: u32 = 512;

/// Why an upload is not a usable picture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Too many bytes, or too many pixels to decode within the limits.
    TooLarge,
    /// Not PNG, JPEG or WebP by its magic bytes.
    Unsupported,
    /// Claims to be an image but does not decode.
    Invalid,
}

/// A stored avatar: a PNG and its side in pixels.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Avatar {
    pub png: Vec<u8>,
    pub size: u32,
}

pub const MEDIA_TYPE: &str = "image/png";

/// The format `bytes` begin with, if it is one the server takes.
pub fn sniff(bytes: &[u8]) -> Option<ImageFormat> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(ImageFormat::Png)
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some(ImageFormat::Jpeg)
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(ImageFormat::WebP)
    } else {
        None
    }
}

/// Checks and re-encodes an upload as an avatar.
///
/// # Errors
/// Refuses uploads that are too large, of another format, or not decodable.
pub fn process(bytes: &[u8]) -> Result<Avatar, Refusal> {
    if bytes.len() > MAX_UPLOAD_BYTES {
        return Err(Refusal::TooLarge);
    }
    let format = sniff(bytes).ok_or(Refusal::Unsupported)?;
    let square = centre_square(&decode(bytes, format)?);
    let mut png = Vec::new();
    square
        .write_to(&mut Cursor::new(&mut png), ImageFormat::Png)
        .map_err(|_| Refusal::Invalid)?;
    Ok(Avatar {
        png,
        size: square.width(),
    })
}

/// The centre square, scaled down to at most [`AVATAR_SIZE`]. It is read
/// through a view, so the decoded picture is never copied whole.
fn centre_square(image: &DynamicImage) -> RgbaImage {
    let (width, height) = image.dimensions();
    let side = width.min(height);
    let view = imageops::crop_imm(image, (width - side) / 2, (height - side) / 2, side, side);
    let target = side.min(AVATAR_SIZE);
    if target == side {
        view.to_image()
    } else {
        imageops::resize(&*view, target, target, FilterType::Lanczos3)
    }
}

/// Decodes within the limits, upright as its EXIF orientation says. The
/// dimensions are checked from the header, before any pixel is decoded, and
/// allocations are bounded.
fn decode(bytes: &[u8], format: ImageFormat) -> Result<DynamicImage, Refusal> {
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|error| refusal(&error))?;
    let orientation = decoder.orientation().map_err(|error| refusal(&error))?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(|error| refusal(&error))?;
    if image.width() == 0 || image.height() == 0 {
        return Err(Refusal::Invalid);
    }
    image.apply_orientation(orientation);
    Ok(image)
}

fn refusal(error: &ImageError) -> Refusal {
    match error {
        ImageError::Limits(_) => Refusal::TooLarge,
        _ => Refusal::Invalid,
    }
}

#[cfg(test)]
mod tests;

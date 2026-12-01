//! The width and height of an image attachment, read from its header without
//! decoding a pixel (ADR 0025). Only PNG, JPEG, GIF and WebP are read; a
//! header that is malformed, or claims a side of zero or above [`MAX_SIDE`],
//! gives none, and the file is then served as a download only.

use std::io::{self, Read, Seek, SeekFrom};

/// Larger images are not shown inline.
pub const MAX_SIDE: u32 = 16_384;

/// Width and height of the image in `file`, of type `media_type`.
///
/// # Errors
/// Fails when the file cannot be read; a malformed header is `Ok(None)`.
pub fn read<R: Read + Seek>(file: &mut R, media_type: &str) -> io::Result<Option<(u32, u32)>> {
    file.seek(SeekFrom::Start(0))?;
    let found = match media_type {
        "image/png" => png(&head(file, 24)?),
        "image/gif" => gif(&head(file, 10)?),
        "image/webp" => webp(&head(file, 30)?),
        "image/jpeg" => jpeg(file)?,
        _ => None,
    };
    Ok(found.filter(|&(width, height)| {
        (1..=MAX_SIDE).contains(&width) && (1..=MAX_SIDE).contains(&height)
    }))
}

/// Up to `length` bytes from the current position.
fn head<R: Read>(file: &mut R, length: u64) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    file.take(length).read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn be32(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

fn le16(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from(u16::from_le_bytes(
        bytes.get(at..at + 2)?.try_into().ok()?,
    )))
}

fn le24(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at + 3)?;
    Some(u32::from(b[0]) | u32::from(b[1]) << 8 | u32::from(b[2]) << 16)
}

/// The IHDR chunk, which must come first.
fn png(bytes: &[u8]) -> Option<(u32, u32)> {
    (bytes.get(12..16) == Some(b"IHDR")).then_some(())?;
    Some((be32(bytes, 16)?, be32(bytes, 20)?))
}

/// The logical screen descriptor.
fn gif(bytes: &[u8]) -> Option<(u32, u32)> {
    Some((le16(bytes, 6)?, le16(bytes, 8)?))
}

/// The first chunk: lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`).
fn webp(bytes: &[u8]) -> Option<(u32, u32)> {
    match bytes.get(12..16)? {
        b"VP8 " => {
            (bytes.get(23..26) == Some(&[0x9d, 0x01, 0x2a])).then_some(())?;
            Some((le16(bytes, 26)? & 0x3fff, le16(bytes, 28)? & 0x3fff))
        }
        b"VP8L" => {
            (bytes.get(20) == Some(&0x2f)).then_some(())?;
            let bits = u32::from_le_bytes(bytes.get(21..25)?.try_into().ok()?);
            Some(((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1))
        }
        b"VP8X" => Some((le24(bytes, 24)? + 1, le24(bytes, 27)? + 1)),
        _ => None,
    }
}

/// Segments of a JPEG are walked, each skipped by its length, until a
/// start-of-frame marker gives the size. At most [`MAX_SEGMENTS`] are read.
fn jpeg<R: Read + Seek>(file: &mut R) -> io::Result<Option<(u32, u32)>> {
    file.seek(SeekFrom::Start(2))?;
    for _ in 0..MAX_SEGMENTS {
        let marker = head(file, 4)?;
        let [0xff, kind, high, low] = marker[..] else {
            return Ok(None);
        };
        let length = u16::from_be_bytes([high, low]);
        if is_start_of_frame(kind) {
            let frame = head(file, 5)?;
            let size = frame.get(1..5).map(|b| {
                let height = u16::from_be_bytes([b[0], b[1]]);
                (
                    u32::from(u16::from_be_bytes([b[2], b[3]])),
                    u32::from(height),
                )
            });
            return Ok(size);
        }
        if length < 2 {
            return Ok(None);
        }
        file.seek(SeekFrom::Current(i64::from(length) - 2))?;
    }
    Ok(None)
}

/// A hostile file can chain empty segments; real headers have a few dozen.
const MAX_SEGMENTS: usize = 1024;

/// SOF0 to SOF15, which are not DHT (C4), JPG (C8) or DAC (CC).
fn is_start_of_frame(kind: u8) -> bool {
    (0xc0..=0xcf).contains(&kind) && !matches!(kind, 0xc4 | 0xc8 | 0xcc)
}

#[cfg(test)]
mod tests;

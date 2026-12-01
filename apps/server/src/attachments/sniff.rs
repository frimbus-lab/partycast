//! What a file is, from its bytes alone (ADR 0025). The uploader's
//! `Content-Type` and the file's extension are never consulted: a fixed table
//! of signatures names the type, valid UTF-8 that does not begin with `<` is
//! plain text, and everything else, markup included, is
//! `application/octet-stream`, which is never shown inline.

/// Bytes of the start of a file that [`signature`] reads.
pub const HEAD: usize = 64;

pub const OCTET_STREAM: &str = "application/octet-stream";
pub const TEXT: &str = "text/plain";

/// The image types served inline and previewed: the only types whose
/// dimensions the server reads.
pub const INLINE_IMAGES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/// The type the first bytes of a file name, if they match a signature.
pub fn signature(head: &[u8]) -> Option<&'static str> {
    let at = |offset: usize, magic: &[u8]| head.get(offset..offset + magic.len()) == Some(magic);
    let riff = |form: &[u8]| at(0, b"RIFF") && at(8, form);
    let table: [(bool, &'static str); 16] = [
        (at(0, b"\x89PNG\r\n\x1a\n"), "image/png"),
        (at(0, &[0xff, 0xd8, 0xff]), "image/jpeg"),
        (at(0, b"GIF87a") || at(0, b"GIF89a"), "image/gif"),
        (riff(b"WEBP"), "image/webp"),
        (riff(b"WAVE"), "audio/wav"),
        (at(0, b"%PDF-"), "application/pdf"),
        (
            at(0, b"PK\x03\x04") || at(0, b"PK\x05\x06"),
            "application/zip",
        ),
        (at(0, &[0x1f, 0x8b]), "application/gzip"),
        (
            at(0, &[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]),
            "application/x-7z-compressed",
        ),
        (at(4, b"ftypqt  "), "video/quicktime"),
        (at(4, b"ftyp"), "video/mp4"),
        (at(0, &[0x1a, 0x45, 0xdf, 0xa3]), matroska(head)),
        (at(0, b"OggS"), "audio/ogg"),
        (at(0, b"fLaC"), "audio/flac"),
        (at(0, b"ID3"), "audio/mpeg"),
        (is_mpeg_frame(head), "audio/mpeg"),
    ];
    table
        .into_iter()
        .find_map(|(matches, media_type)| matches.then_some(media_type))
}

/// `WebM` declares its document type in the header; other Matroska does not.
fn matroska(head: &[u8]) -> &'static str {
    if head.windows(4).any(|window| window == b"webm") {
        "video/webm"
    } else {
        "video/x-matroska"
    }
}

/// An MPEG audio frame header: 11 sync bits, a known version and layer III.
fn is_mpeg_frame(head: &[u8]) -> bool {
    matches!(head, [0xff, second, ..] if second & 0xe0 == 0xe0 && second & 0x18 != 0x08 && second & 0x06 == 0x02)
}

/// Whether a file is plain text, fed in chunks: valid UTF-8 throughout,
/// without NUL characters, and not beginning with `<` (after a byte-order
/// mark and whitespace), so markup such as HTML and SVG never counts.
#[derive(Debug, Clone, Default)]
pub struct TextCheck {
    failed: bool,
    /// The bytes of a character split between chunks.
    carry: Vec<u8>,
    /// Whether a character other than whitespace or a byte-order mark came.
    started: bool,
}

impl TextCheck {
    pub fn feed(&mut self, chunk: &[u8]) {
        if self.failed {
            return;
        }
        let mut bytes = std::mem::take(&mut self.carry);
        bytes.extend_from_slice(chunk);
        let valid = match std::str::from_utf8(&bytes) {
            Ok(text) => text,
            Err(error) if error.error_len().is_none() => {
                let (valid, rest) = bytes.split_at(error.valid_up_to());
                self.carry = rest.to_vec();
                std::str::from_utf8(valid).unwrap_or_default()
            }
            Err(_) => {
                self.failed = true;
                return;
            }
        };
        self.check(valid);
    }

    fn check(&mut self, text: &str) {
        if text.contains('\0') {
            self.failed = true;
            return;
        }
        if !self.started {
            let rest = text.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
            if let Some(first) = rest.chars().next() {
                self.started = true;
                self.failed = first == '<';
            }
        }
    }

    /// Whether everything fed was plain text, with no character cut off.
    pub fn is_text(&self) -> bool {
        !self.failed && self.carry.is_empty()
    }
}

/// The type of a whole file: its signature, else text, else unknown.
pub fn media_type(head: &[u8], text: &TextCheck) -> &'static str {
    signature(head).unwrap_or(if text.is_text() { TEXT } else { OCTET_STREAM })
}

#[cfg(test)]
mod tests;

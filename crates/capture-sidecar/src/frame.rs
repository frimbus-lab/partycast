//! The helper's output, version 1 (`docs/spec/capture.md`): a stream of frames on
//! standard output, each an 8-byte header (`PC`, the version, the kind, and the
//! payload's length, little-endian) and at most `MAX_PAYLOAD` bytes of payload.

use std::io::{self, Write};

use crate::failure::Failure;

/// The two bytes every frame starts with.
pub const MAGIC: [u8; 2] = *b"PC";
/// The version of this framing.
pub const VERSION: u8 = 1;
/// Header bytes before each payload.
pub const HEADER_LEN: usize = 8;
/// The most payload one frame carries; a reader refuses more.
pub const MAX_PAYLOAD: usize = 64 * 1024;

/// The one format version 1 sends: 48 kHz, two channels, signed 16-bit little-endian.
pub const SAMPLE_RATE: u32 = 48_000;
pub const CHANNELS: u16 = 2;
pub const FORMAT_S16LE: u16 = 1;
/// Bytes per frame of samples (one sample for each channel).
pub const BLOCK_ALIGN: usize = 4;
/// Bytes before the samples in an `audio` payload: the position and the flags.
pub const AUDIO_PREFIX: usize = 12;
/// The most sample bytes one `audio` frame carries, whole blocks only.
pub const MAX_PCM: usize = (MAX_PAYLOAD - AUDIO_PREFIX) / BLOCK_ALIGN * BLOCK_ALIGN;

/// `audio` flag: the samples do not follow on from the previous frame's.
pub const FLAG_DISCONTINUITY: u32 = 1;
/// `audio` flag: the system marked the samples silent (they are zeros).
pub const FLAG_SILENT: u32 = 2;

const KIND_HELLO: u8 = 1;
const KIND_AUDIO: u8 = 2;
const KIND_HEARTBEAT: u8 = 3;
const KIND_FAILURE: u8 = 4;

/// One frame of the helper's output.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Frame {
    /// The capture started: the format of every `audio` frame, and the process captured.
    Hello {
        sample_rate: u32,
        channels: u16,
        format: u16,
        pid: u32,
    },
    /// Samples, starting `position` sample frames after the capture began.
    Audio {
        position: u64,
        flags: u32,
        pcm: Vec<u8>,
    },
    /// Nothing to send, but alive.
    Heartbeat,
    /// The capture cannot go on; the helper exits after sending it.
    Failure(Failure),
}

/// Why bytes are not a frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum FrameError {
    #[error("not a capture frame")]
    BadMagic,
    #[error("unsupported framing version {0}")]
    BadVersion(u8),
    #[error("unknown frame kind {0}")]
    BadKind(u8),
    #[error("a payload of {0} bytes is over the limit")]
    TooLong(usize),
    #[error("a malformed payload")]
    BadPayload,
}

impl Frame {
    /// The frame's bytes, header first. Callers keep `pcm` within `MAX_PCM`.
    pub fn encode(&self) -> Vec<u8> {
        let (kind, payload) = self.payload();
        debug_assert!(payload.len() <= MAX_PAYLOAD);
        let length = u32::try_from(payload.len()).expect("payloads stay within MAX_PAYLOAD");
        let mut bytes = Vec::with_capacity(HEADER_LEN + payload.len());
        bytes.extend_from_slice(&MAGIC);
        bytes.extend_from_slice(&[VERSION, kind]);
        bytes.extend_from_slice(&length.to_le_bytes());
        bytes.extend_from_slice(&payload);
        bytes
    }

    /// The frame's kind and payload.
    fn payload(&self) -> (u8, Vec<u8>) {
        match self {
            Frame::Hello {
                sample_rate,
                channels,
                format,
                pid,
            } => {
                let mut payload = Vec::with_capacity(12);
                payload.extend_from_slice(&sample_rate.to_le_bytes());
                payload.extend_from_slice(&channels.to_le_bytes());
                payload.extend_from_slice(&format.to_le_bytes());
                payload.extend_from_slice(&pid.to_le_bytes());
                (KIND_HELLO, payload)
            }
            Frame::Audio {
                position,
                flags,
                pcm,
            } => {
                let mut payload = Vec::with_capacity(AUDIO_PREFIX + pcm.len());
                payload.extend_from_slice(&position.to_le_bytes());
                payload.extend_from_slice(&flags.to_le_bytes());
                payload.extend_from_slice(pcm);
                (KIND_AUDIO, payload)
            }
            Frame::Heartbeat => (KIND_HEARTBEAT, Vec::new()),
            Frame::Failure(failure) => (KIND_FAILURE, failure.code().to_le_bytes().to_vec()),
        }
    }

    /// Writes the frame and flushes it.
    pub fn write_to(&self, out: &mut impl Write) -> io::Result<()> {
        out.write_all(&self.encode())?;
        out.flush()
    }

    /// The hello of version 1's one format.
    pub fn hello(pid: u32) -> Frame {
        Frame::Hello {
            sample_rate: SAMPLE_RATE,
            channels: CHANNELS,
            format: FORMAT_S16LE,
            pid,
        }
    }
}

/// Reads one frame from the start of `bytes`: the frame and its length in bytes, `None`
/// while the bytes are a frame's beginning, or why they cannot be one. A header is
/// judged as soon as it is whole, so an oversized length fails before its payload comes.
pub fn decode(bytes: &[u8]) -> Result<Option<(Frame, usize)>, FrameError> {
    if bytes.len() >= 2 && bytes[..2] != MAGIC {
        return Err(FrameError::BadMagic);
    }
    if bytes.len() < HEADER_LEN {
        return Ok(None);
    }
    if bytes[2] != VERSION {
        return Err(FrameError::BadVersion(bytes[2]));
    }
    let kind = bytes[3];
    let length = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
    if length > MAX_PAYLOAD {
        return Err(FrameError::TooLong(length));
    }
    let Some(payload) = bytes.get(HEADER_LEN..HEADER_LEN + length) else {
        return Ok(None);
    };
    Ok(Some((payload_frame(kind, payload)?, HEADER_LEN + length)))
}

fn payload_frame(kind: u8, payload: &[u8]) -> Result<Frame, FrameError> {
    match kind {
        KIND_HELLO if payload.len() == 12 => Ok(Frame::Hello {
            sample_rate: u32::from_le_bytes(payload[0..4].try_into().expect("4 bytes")),
            channels: u16::from_le_bytes([payload[4], payload[5]]),
            format: u16::from_le_bytes([payload[6], payload[7]]),
            pid: u32::from_le_bytes(payload[8..12].try_into().expect("4 bytes")),
        }),
        KIND_AUDIO
            if payload.len() >= AUDIO_PREFIX
                && (payload.len() - AUDIO_PREFIX).is_multiple_of(BLOCK_ALIGN) =>
        {
            Ok(Frame::Audio {
                position: u64::from_le_bytes(payload[0..8].try_into().expect("8 bytes")),
                flags: u32::from_le_bytes(payload[8..12].try_into().expect("4 bytes")),
                pcm: payload[AUDIO_PREFIX..].to_vec(),
            })
        }
        KIND_HEARTBEAT if payload.is_empty() => Ok(Frame::Heartbeat),
        KIND_FAILURE if payload.len() == 2 => {
            Failure::from_code(u16::from_le_bytes([payload[0], payload[1]]))
                .map(Frame::Failure)
                .ok_or(FrameError::BadPayload)
        }
        KIND_HELLO | KIND_AUDIO | KIND_HEARTBEAT | KIND_FAILURE => Err(FrameError::BadPayload),
        other => Err(FrameError::BadKind(other)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_header_is_judged_before_its_payload_arrives() {
        let mut header = Frame::Heartbeat.encode();
        header[4..8].copy_from_slice(&u32::try_from(MAX_PAYLOAD + 1).unwrap().to_le_bytes());
        assert_eq!(decode(&header), Err(FrameError::TooLong(MAX_PAYLOAD + 1)));
        assert_eq!(decode(b"XX"), Err(FrameError::BadMagic));
        assert_eq!(decode(b"P"), Ok(None));
    }

    #[test]
    fn refuses_unknown_versions_kinds_and_payloads() {
        let mut frame = Frame::Heartbeat.encode();
        frame[2] = 2;
        assert_eq!(decode(&frame), Err(FrameError::BadVersion(2)));
        frame[2] = VERSION;
        frame[3] = 9;
        assert_eq!(decode(&frame), Err(FrameError::BadKind(9)));
        let failure = [&MAGIC[..], &[VERSION, KIND_FAILURE, 2, 0, 0, 0, 99, 0]].concat();
        assert_eq!(decode(&failure), Err(FrameError::BadPayload));
        let short_hello = [&MAGIC[..], &[VERSION, KIND_HELLO, 1, 0, 0, 0, 0]].concat();
        assert_eq!(decode(&short_hello), Err(FrameError::BadPayload));
    }
}

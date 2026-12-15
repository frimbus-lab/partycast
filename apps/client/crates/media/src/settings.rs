//! The settings a screen share is published with: the media policy of
//! `docs/architecture.md` ("Media policy") as values that can be checked.

use std::fmt;
use std::str::FromStr;

use serde::Serialize;

/// The share presets of the media policy, in bits per second: Balanced, High and
/// Maximum (ADR 0019).
pub const SHARE_PRESETS_BPS: [u64; 3] = [8_000_000, 12_000_000, 20_000_000];

/// The box a share fits in: Full HD. A screen of another shape is scaled to fit
/// inside it, in its own shape, never enlarged.
pub const SHARE_BOX: Size = Size {
    width: 1920,
    height: 1080,
};

/// The frame rate a share asks for.
pub const SHARE_FPS: u32 = 60;

/// A picture's width and height in pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Size {
    pub width: u32,
    pub height: u32,
}

/// A video codec the SDK can publish. The policy shares in H.264; the others are
/// here to compare against it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum VideoCodec {
    H264,
    Vp8,
    Vp9,
    Av1,
}

/// Which encoder the SDK should prefer. `Auto` is what the app would use; the
/// others show what each kind of encoder does on a computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EncoderPreference {
    Auto,
    Software,
    Hardware,
}

/// How a share is published: one layer of `size` at `fps`, at most `max_bitrate`
/// bits per second, keeping the frame rate when it must give something up.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ShareSettings {
    pub size: Size,
    pub fps: u32,
    pub max_bitrate: u64,
    pub codec: VideoCodec,
    pub encoder: EncoderPreference,
}

/// Why share settings were refused.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SettingsError {
    #[error("the width must be an even number from 16 to 7680, not {0}")]
    Width(u32),
    #[error("the height must be an even number from 16 to 4320, not {0}")]
    Height(u32),
    #[error("the frame rate must be from 1 to 240, not {0}")]
    Fps(u32),
    #[error("the bitrate must be from 100000 to 100000000 bits per second, not {0}")]
    Bitrate(u64),
}

impl ShareSettings {
    /// The policy's share at one of its bitrates, in H.264.
    pub const fn partycast(max_bitrate: u64) -> Self {
        Self {
            size: SHARE_BOX,
            fps: SHARE_FPS,
            max_bitrate,
            codec: VideoCodec::H264,
            encoder: EncoderPreference::Auto,
        }
    }

    /// Checks that libwebrtc can be asked for these settings: even sizes, as
    /// I420 frames need, and a frame rate and bitrate an encoder accepts.
    ///
    /// # Errors
    /// The first setting out of range.
    pub fn validate(self) -> Result<Self, SettingsError> {
        let Size { width, height } = self.size;
        if !(16..=7680).contains(&width) || width % 2 != 0 {
            return Err(SettingsError::Width(width));
        }
        if !(16..=4320).contains(&height) || height % 2 != 0 {
            return Err(SettingsError::Height(height));
        }
        if !(1..=240).contains(&self.fps) {
            return Err(SettingsError::Fps(self.fps));
        }
        if !(100_000..=100_000_000).contains(&self.max_bitrate) {
            return Err(SettingsError::Bitrate(self.max_bitrate));
        }
        Ok(self)
    }
}

/// The size a picture of `source` is sent at inside `bounds`: scaled down to fit
/// in its own shape, never enlarged, with even sides of at least two pixels, as
/// Chromium sends a screen captured with an ideal size and nothing exact.
pub fn fit_within(source: Size, bounds: Size) -> Size {
    let (sw, sh) = (
        u64::from(source.width.max(1)),
        u64::from(source.height.max(1)),
    );
    let (bw, bh) = (u64::from(bounds.width), u64::from(bounds.height));
    let (width, height) = if sw <= bw && sh <= bh {
        (sw, sh)
    } else if sw * bh > sh * bw {
        // Wider than the box: the width fills it.
        (bw, (sh * bw + sw / 2) / sw)
    } else {
        (((sw * bh + sh / 2) / sh), bh)
    };
    Size {
        width: even(width),
        height: even(height),
    }
}

/// `value` rounded down to an even number, at least 2.
fn even(value: u64) -> u32 {
    let value = u32::try_from(value).unwrap_or(u32::MAX);
    (value & !1).max(2)
}

impl FromStr for VideoCodec {
    type Err = String;

    fn from_str(name: &str) -> Result<Self, Self::Err> {
        match name.to_ascii_lowercase().as_str() {
            "h264" => Ok(Self::H264),
            "vp8" => Ok(Self::Vp8),
            "vp9" => Ok(Self::Vp9),
            "av1" => Ok(Self::Av1),
            _ => Err(format!("{name} is not h264, vp8, vp9 or av1")),
        }
    }
}

impl fmt::Display for VideoCodec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::H264 => "h264",
            Self::Vp8 => "vp8",
            Self::Vp9 => "vp9",
            Self::Av1 => "av1",
        })
    }
}

impl FromStr for EncoderPreference {
    type Err = String;

    fn from_str(name: &str) -> Result<Self, Self::Err> {
        match name.to_ascii_lowercase().as_str() {
            "auto" => Ok(Self::Auto),
            "software" => Ok(Self::Software),
            "hardware" => Ok(Self::Hardware),
            _ => Err(format!("{name} is not auto, software or hardware")),
        }
    }
}

impl fmt::Display for EncoderPreference {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Auto => "auto",
            Self::Software => "software",
            Self::Hardware => "hardware",
        })
    }
}

#[cfg(test)]
mod tests;

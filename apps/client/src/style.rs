//! Theme tokens as GPUI values. Views name a role, never a colour.

use gpui::{Pixels, Rems, Rgba, px, rems, rgb};
use partycast_client_core::theme::{Role as Token, Theme};

/// The colour `theme` gives `token`.
pub fn color(theme: &Theme, token: Token) -> Rgba {
    rgb(theme.colors.get(token).to_u32())
}

/// A text size of the theme's scale, which is in rem.
pub fn text(size: f32) -> Rems {
    rems(size)
}

/// A corner radius of the theme, which is in pixels.
pub fn radius(pixels: u8) -> Pixels {
    px(f32::from(pixels))
}

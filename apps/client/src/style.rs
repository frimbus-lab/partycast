//! Theme tokens as GPUI values. Views name a role, never a colour.

use gpui::{
    App, Font, FontFallbacks, FontFeatures, FontStyle, FontWeight, Global, Hsla, Pixels, Rems,
    Rgba, SharedString, px, rems, rgb,
};
use partycast_client_core::theme::{Role as Token, Theme};

/// The theme the window draws with, for views that are entities of their own.
pub struct ThemeInUse(pub Theme);

impl Global for ThemeInUse {}

/// The theme in use; the shell sets it before any view renders.
pub fn theme(cx: &App) -> &Theme {
    &cx.global::<ThemeInUse>().0
}

/// The colour `theme` gives `token`.
pub fn color(theme: &Theme, token: Token) -> Rgba {
    rgb(theme.colors.get(token).to_u32())
}

/// The colour `theme` gives `token`, at `opacity` from 0 to 1.
pub fn faded(theme: &Theme, token: Token, opacity: f32) -> Hsla {
    Hsla::from(color(theme, token)).opacity(opacity)
}

/// A text size of the theme's scale, which is in rem.
pub fn text(size: f32) -> Rems {
    rems(size)
}

/// A corner radius of the theme, which is in pixels.
pub fn radius(pixels: u8) -> Pixels {
    px(f32::from(pixels))
}

/// The theme's interface font.
pub fn ui_font(theme: &Theme) -> Font {
    font(&theme.fonts.ui, ".SystemUIFont")
}

/// The theme's code font. GPUI has no generic `monospace` family, so where the
/// theme names one the system's own monospace fonts stand in for it.
pub fn code_font(theme: &Theme) -> Font {
    let fallback = if cfg!(target_os = "windows") {
        "Consolas"
    } else if cfg!(target_os = "macos") {
        "Menlo"
    } else {
        "DejaVu Sans Mono"
    };
    font(&theme.fonts.code, fallback)
}

/// A font of the first family in `families` that is not a CSS generic name, with
/// the others as fallbacks; `generic` stands for the generic names.
fn font(families: &[String], generic: &str) -> Font {
    let named: Vec<String> = families
        .iter()
        .map(|family| match family.as_str() {
            "system-ui" | "sans-serif" | "serif" | "ui-monospace" | "monospace" => {
                generic.to_owned()
            }
            other => other.to_owned(),
        })
        .collect();
    let (family, rest) = named
        .split_first()
        .map_or((generic.to_owned(), Vec::new()), |(first, rest)| {
            (first.clone(), rest.to_vec())
        });
    Font {
        family: SharedString::from(family),
        features: FontFeatures::default(),
        fallbacks: Some(FontFallbacks::from_fonts(rest)),
        weight: FontWeight::NORMAL,
        style: FontStyle::Normal,
    }
}

//! Colours for themes: what a theme author may write, parsed into one form, and the
//! WCAG 2.2 contrast ratio between two colours. The rules are those of
//! `docs/themes.md`: `#rrggbb`, `#rgb` or `rgb(r, g, b)`, and nothing else.

use std::fmt;

/// An opaque sRGB colour.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Color {
    pub red: u8,
    pub green: u8,
    pub blue: u8,
}

impl Color {
    pub const fn rgb(red: u8, green: u8, blue: u8) -> Self {
        Self { red, green, blue }
    }

    /// `text` as a colour, if it is `#rgb`, `#rrggbb` or `rgb(r, g, b)` with channels
    /// up to 255. No names, no alpha, no functions that compute.
    pub fn parse(text: &str) -> Option<Self> {
        let text = text.trim();
        parse_hex(text).or_else(|| parse_rgb(text))
    }

    /// The colour as `0xRRGGBB`.
    pub const fn to_u32(self) -> u32 {
        ((self.red as u32) << 16) | ((self.green as u32) << 8) | self.blue as u32
    }

    /// Relative luminance (WCAG 2.2), from 0 to 1.
    pub fn luminance(self) -> f64 {
        let linear = |channel: u8| {
            let value = f64::from(channel) / 255.0;
            if value <= 0.040_45 {
                value / 12.92
            } else {
                ((value + 0.055) / 1.055).powf(2.4)
            }
        };
        0.2126 * linear(self.red) + 0.7152 * linear(self.green) + 0.0722 * linear(self.blue)
    }

    /// The contrast ratio of two colours, from 1 to 21.
    pub fn contrast(self, other: Self) -> f64 {
        let (a, b) = (self.luminance(), other.luminance());
        (a.max(b) + 0.05) / (a.min(b) + 0.05)
    }
}

/// `#rrggbb`, lower case: the form a theme file is normalized to.
impl fmt::Display for Color {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "#{:02x}{:02x}{:02x}", self.red, self.green, self.blue)
    }
}

fn parse_hex(text: &str) -> Option<Color> {
    let digits = text.strip_prefix('#')?;
    if !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let value = u32::from_str_radix(digits, 16).ok()?;
    let [_, red, green, blue] = match digits.len() {
        6 => value.to_be_bytes(),
        // Each digit of `#rgb` is doubled: 0xf becomes 0xff.
        3 => (((value & 0xf00) * 0x1100) | ((value & 0x0f0) * 0x110) | ((value & 0x00f) * 0x11))
            .to_be_bytes(),
        _ => return None,
    };
    Some(Color::rgb(red, green, blue))
}

fn parse_rgb(text: &str) -> Option<Color> {
    if !text.get(..4)?.eq_ignore_ascii_case("rgb(") {
        return None;
    }
    let mut rest = text[4..].strip_suffix(')')?.trim_start();
    let red = channel(&mut rest)?;
    separator(&mut rest)?;
    let green = channel(&mut rest)?;
    separator(&mut rest)?;
    let blue = channel(&mut rest)?;
    rest.trim()
        .is_empty()
        .then_some(Color::rgb(red, green, blue))
}

/// One to three digits, at most 255.
fn channel(rest: &mut &str) -> Option<u8> {
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    if !(1..=3).contains(&digits) {
        return None;
    }
    let value = rest[..digits].parse::<u16>().ok()?;
    *rest = &rest[digits..];
    u8::try_from(value).ok()
}

/// One comma or one space between channels, with any white space around it.
fn separator(rest: &mut &str) -> Option<()> {
    let end = rest
        .find(|character: char| !(character.is_whitespace() || character == ','))
        .unwrap_or(rest.len());
    let gap = &rest[..end];
    let commas = gap.matches(',').count();
    *rest = &rest[end..];
    (commas == 1 || (commas == 0 && gap.contains(' '))).then_some(())
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::Color;

    #[test]
    fn the_three_forms_a_theme_may_use_are_colours() {
        assert_eq!(Color::parse("#120f19"), Some(Color::rgb(0x12, 0x0f, 0x19)));
        assert_eq!(Color::parse(" #FA0 "), Some(Color::rgb(0xff, 0xaa, 0x00)));
        assert_eq!(
            Color::parse("rgb(18, 15, 25)"),
            Some(Color::rgb(18, 15, 25))
        );
        assert_eq!(
            Color::parse("RGB( 18 15,25 )"),
            Some(Color::rgb(18, 15, 25))
        );
    }

    #[test]
    fn nothing_else_is_a_colour() {
        for text in [
            "",
            "red",
            "#12",
            "#1234",
            "#12345g",
            "#1234567",
            "#+12345",
            "rgb(256, 0, 0)",
            "rgb(1,, 2, 3)",
            "rgb(1\t2\t3)",
            "rgb(1, 2)",
            "rgb(1, 2, 3, 4)",
            "rgb(0001, 2, 3)",
            "rgba(1, 2, 3, 0.5)",
            "rgb(1, 2, 3",
            "url(#fff)",
        ] {
            assert_eq!(Color::parse(text), None, "{text:?}");
        }
    }

    #[test]
    fn contrast_runs_from_one_to_twenty_one() {
        let (black, white) = (Color::rgb(0, 0, 0), Color::rgb(255, 255, 255));
        assert!((black.contrast(white) - 21.0).abs() < 1e-9);
        assert!((white.contrast(black) - 21.0).abs() < 1e-9);
        assert!((white.contrast(white) - 1.0).abs() < 1e-9);
    }

    proptest! {
        #[test]
        fn a_colour_reads_back_from_how_it_is_written(red: u8, green: u8, blue: u8) {
            let color = Color::rgb(red, green, blue);
            prop_assert_eq!(Color::parse(&color.to_string()), Some(color));
            prop_assert_eq!(Color::parse(&format!("rgb({red}, {green}, {blue})")), Some(color));
            prop_assert_eq!(color.to_u32() >> 24, 0);
        }

        #[test]
        fn a_short_colour_doubles_each_digit(digits in "[0-9a-fA-F]{3}") {
            let doubled: String = digits.chars().flat_map(|digit| [digit, digit]).collect();
            prop_assert_eq!(
                Color::parse(&format!("#{digits}")),
                Color::parse(&format!("#{doubled}"))
            );
        }

        #[test]
        fn any_text_is_a_colour_or_is_not(text in "\\PC*") {
            let _ = Color::parse(&text);
        }
    }
}

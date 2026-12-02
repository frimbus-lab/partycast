//! The owner's invitation as a QR code in the terminal, so that it can be
//! scanned from a phone.

use qrcodegen::{QrCode, QrCodeEcc};

/// Light modules around the code, as scanners need.
const QUIET_ZONE: i32 = 2;

/// `text` as a QR code drawn with half blocks, two rows of modules per
/// line. With `ansi`, the colors are set explicitly, so that it scans on a
/// light or dark terminal alike; without, light modules are drawn, which
/// reads right on a dark background.
pub fn render(text: &str, ansi: bool) -> Option<String> {
    let code = QrCode::encode_text(text, QrCodeEcc::Low).ok()?;
    let (start, end) = (-QUIET_ZONE, code.size() + QUIET_ZONE);
    let light = |x: i32, y: i32| !code.get_module(x, y);
    let mut lines = Vec::new();
    for y in (start..end).step_by(2) {
        let row: String = (start..end)
            .map(|x| match (light(x, y), y + 1 < end && light(x, y + 1)) {
                (true, true) => '█',
                (true, false) => '▀',
                (false, true) => '▄',
                (false, false) => ' ',
            })
            .collect();
        lines.push(if ansi {
            format!("\x1b[97;40m{row}\x1b[0m")
        } else {
            row
        });
    }
    Some(lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_a_square_code_with_a_quiet_zone() {
        let link =
            "https://chat.example.com/invite#c=abcdefghijklmnop&f=abcdefghijklmnopqrstuvwxyz234567";
        let drawn = render(link, false).unwrap();
        let lines: Vec<&str> = drawn.lines().collect();
        let width = lines[0].chars().count();
        assert!(lines.iter().all(|line| line.chars().count() == width));
        assert_eq!(lines.len(), width.div_ceil(2));
        assert!(
            lines[0].chars().all(|module| module == '█'),
            "the quiet zone is light"
        );
    }

    #[test]
    fn colors_each_line_for_terminals() {
        let drawn = render("https://chat.example.com", true).unwrap();
        assert!(
            drawn
                .lines()
                .all(|line| line.starts_with("\x1b[97;40m") && line.ends_with("\x1b[0m"))
        );
    }
}

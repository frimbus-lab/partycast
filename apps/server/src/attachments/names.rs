//! File names are untrusted text (ADR 0025). The server keeps a form that is
//! safe to show and to save on any of the three desktop systems, and clients
//! apply the same rule again (`apps/desktop/src/shared/file-name.ts`), since
//! a server may not.

/// Longest name kept, in characters.
pub const MAX_NAME: usize = 128;

/// What a name that sanitizes to nothing becomes.
pub const FALLBACK: &str = "file";

/// Names Windows reserves for devices, in any case and with any extension.
const DEVICES: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// The name to keep for `name`: its last path segment, without control or
/// format characters, with `<>:"/\|?*` replaced by `_`, without spaces or
/// dots at either end, not a Windows device name, at most [`MAX_NAME`]
/// characters, and never empty.
pub fn sanitize(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = last
        .chars()
        .filter(|&c| !is_invisible(c))
        .map(|c| if "<>:\"|?*".contains(c) { '_' } else { c })
        .collect();
    let mut kept: String = trim(&cleaned).chars().take(MAX_NAME).collect();
    kept = trim(&kept).to_owned();
    if kept.is_empty() {
        return FALLBACK.to_owned();
    }
    if is_device(&kept) {
        kept.insert(0, '_');
        let shortened: String = kept.chars().take(MAX_NAME).collect();
        trim(&shortened).clone_into(&mut kept);
    }
    kept
}

fn trim(name: &str) -> &str {
    name.trim_matches(|c: char| c == '.' || c.is_whitespace())
}

/// Control characters, and the format characters that hide or reorder text:
/// bidirectional controls, zero-width characters and the byte-order mark.
fn is_invisible(c: char) -> bool {
    c.is_control()
        || matches!(c,
            '\u{00ad}' | '\u{061c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}'
            | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}' | '\u{fff9}'..='\u{fffb}')
}

fn is_device(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().trim_end();
    DEVICES
        .iter()
        .any(|device| device.eq_ignore_ascii_case(stem))
}

#[cfg(test)]
mod tests;

//! Validation of user-written text: names and message content.

/// Longest nickname or channel name, in Unicode scalar values.
pub const MAX_NAME: usize = 32;

/// Longest message, in Unicode scalar values.
pub const MAX_MESSAGE: usize = 4000;

/// Trims `raw` and returns it if it is a valid nickname or channel name: 1 to
/// [`MAX_NAME`] characters, at least one of them visible, and none that render
/// as nothing or change text direction, which could disguise it as another.
pub fn normalize_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    let length = name.chars().count();
    let valid = (1..=MAX_NAME).contains(&length)
        && !name.chars().any(is_invisible)
        && name.chars().any(|c| !is_joiner(c));
    valid.then(|| name.to_owned())
}

/// Whether `content` is a valid message: not blank, at most [`MAX_MESSAGE`]
/// characters, and free of control characters other than tabs and newlines.
pub fn is_valid_message(content: &str) -> bool {
    !content.trim().is_empty()
        && content.chars().count() <= MAX_MESSAGE
        && !content
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
}

/// Longest reaction, in Unicode scalar values: room for emoji sequences
/// joined with zero-width joiners and modifiers.
pub const MAX_EMOJI: usize = 16;

/// Whether `emoji` can be a reaction: 1 to [`MAX_EMOJI`] characters with no
/// whitespace or control characters. Which emoji exist is the client's concern.
pub fn is_valid_emoji(emoji: &str) -> bool {
    let length = emoji.chars().count();
    (1..=MAX_EMOJI).contains(&length) && !emoji.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// Member ids written as `<@id>` in `content`, deduplicated, in order.
pub fn mentions(content: &str) -> Vec<u64> {
    let mut ids = Vec::new();
    for candidate in content.split("<@").skip(1) {
        let Some((digits, _)) = candidate.split_once('>') else {
            continue;
        };
        let valid =
            !digits.is_empty() && digits.len() <= 15 && digits.bytes().all(|b| b.is_ascii_digit());
        if let Some(id) = valid.then(|| digits.parse().ok()).flatten()
            && !ids.contains(&id)
        {
            ids.push(id);
        }
    }
    ids
}

/// Controls, format characters (Unicode category Cf) and other
/// default-ignorable code points, except the joiners that emoji sequences need.
fn is_invisible(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{00AD}'
                | '\u{034F}'
                | '\u{0600}'..='\u{0605}'
                | '\u{061C}'
                | '\u{06DD}'
                | '\u{070F}'
                | '\u{0890}'..='\u{0891}'
                | '\u{08E2}'
                | '\u{115F}'..='\u{1160}'
                | '\u{17B4}'..='\u{17B5}'
                | '\u{180B}'..='\u{180F}'
                | '\u{200B}'..='\u{200C}'
                | '\u{200E}'..='\u{200F}'
                | '\u{2028}'..='\u{202E}'
                | '\u{2060}'..='\u{206F}'
                | '\u{3164}'
                | '\u{FEFF}'
                | '\u{FFA0}'
                | '\u{FFF0}'..='\u{FFFB}'
                | '\u{110BD}'
                | '\u{110CD}'
                | '\u{13430}'..='\u{1343F}'
                | '\u{1BCA0}'..='\u{1BCA3}'
                | '\u{1D173}'..='\u{1D17A}'
                | '\u{E0000}'..='\u{E0FFF}'
        )
}

/// The zero-width joiner and variation selectors: allowed inside emoji, but
/// a name made only of them would look blank.
fn is_joiner(c: char) -> bool {
    matches!(c, '\u{200D}' | '\u{FE00}'..='\u{FE0F}')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_trimmed_and_bounded() {
        assert_eq!(normalize_name("  Ana  ").as_deref(), Some("Ana"));
        assert_eq!(normalize_name("Zoë 🎮").as_deref(), Some("Zoë 🎮"));
        let family = "👨\u{200D}👩\u{200D}👧 ❤\u{FE0F}";
        assert_eq!(normalize_name(family).as_deref(), Some(family));
        assert_eq!(normalize_name(&"a".repeat(32)).map(|n| n.len()), Some(32));
        for invalid in [
            "",
            "   ",
            &"a".repeat(33),
            "A\nna",
            "Ana\u{202E}",
            "A\u{200B}na",
            "\u{3164}",
            "\u{200D}",
            "A\u{061C}na",
            "A\u{2028}na",
            "A\u{00AD}na",
            "A\u{180E}na",
            "\u{0600}1",
            "A\u{110BD}na",
            "A\u{13430}na",
        ] {
            assert_eq!(normalize_name(invalid), None, "{invalid:?}");
        }
    }

    #[test]
    fn messages_allow_line_breaks_but_not_blank_or_oversized_text() {
        assert!(is_valid_message("hi\n\tthere"));
        assert!(is_valid_message(&"é".repeat(MAX_MESSAGE)));
        for invalid in ["", " \n ", "bell\u{7}", &"a".repeat(MAX_MESSAGE + 1)] {
            assert!(!is_valid_message(invalid), "{invalid:?}");
        }
    }

    #[test]
    fn mentions_are_parsed_once_each() {
        assert_eq!(mentions("hi <@12> and <@3>, <@12>!"), [12, 3]);
        assert_eq!(
            mentions("<@> <@x1> <@1 > <@9999999999999999> <@4"),
            [] as [u64; 0]
        );
    }
}

#[cfg(test)]
mod properties;

#[cfg(test)]
mod vectors;

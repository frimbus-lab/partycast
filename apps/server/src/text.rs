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
        && !name.chars().any(|c| is_invisible(c) || looks_blank(c))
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

/// Whether `emoji` can be a reaction (chat spec §2): 1 to [`MAX_EMOJI`] characters
/// with no whitespace or control characters, that show as an emoji: one of them has
/// the `Emoji_Presentation` property, or U+FE0F follows one with the `Emoji` property.
/// So `©` alone is text, and `©\u{FE0F}` is an emoji. Which sequences exist beyond
/// that is the client's concern.
pub fn is_valid_emoji(emoji: &str) -> bool {
    let length = emoji.chars().count();
    (1..=MAX_EMOJI).contains(&length)
        && !emoji.chars().any(|c| c.is_whitespace() || c.is_control())
        && shows_as_emoji(emoji)
}

/// Whether some character of `text` has the default emoji presentation, or asks for it.
fn shows_as_emoji(text: &str) -> bool {
    let characters: Vec<char> = text.chars().collect();
    characters
        .iter()
        .any(|&c| has(emoji_tables::EMOJI_PRESENTATION, c))
        || characters
            .windows(2)
            .any(|pair| pair[1] == '\u{FE0F}' && has(emoji_tables::EMOJI, pair[0]))
}

/// Whether `c` is in the sorted, inclusive `ranges`.
fn has(ranges: &[(u32, u32)], c: char) -> bool {
    let point = u32::from(c);
    ranges
        .binary_search_by(|&(first, last)| {
            if last < point {
                std::cmp::Ordering::Less
            } else if first > point {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        })
        .is_ok()
}

/// Member ids mentioned in `content`, deduplicated, in order: the `<@id>`
/// mentions of the message formatting (chat spec §6), so text in code or
/// escaped is never a mention.
pub fn mentions(content: &str) -> Vec<u64> {
    partycast_protocol::markdown::mentions(content)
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

/// Characters that are not default-ignorable but still render as nothing: the
/// Braille pattern blank, so "Ana\u{2800}" cannot pass for "Ana". The Hangul
/// fillers (U+115F, U+1160, U+3164, U+FFA0) are default-ignorable and
/// [`is_invisible`] already refuses them.
fn looks_blank(c: char) -> bool {
    c == '\u{2800}'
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
            "Ana\u{2800}",
            "\u{2800}",
            "A\u{115F}na",
            "A\u{1160}na",
            "Ana\u{3164}",
            "Ana\u{FFA0}",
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
        assert_eq!(mentions("hi <@12> and <@3>, *<@12>*!"), [12, 3]);
        assert_eq!(
            mentions("<@> <@x1> <@1 > <@9999999999999999> <@4 <@07> <@0>"),
            [] as [u64; 0]
        );
        assert_eq!(mentions("`<@5>` \\<@6>\n```\n<@7>\n```"), [] as [u64; 0]);
    }
}

mod emoji_tables;

#[cfg(test)]
mod properties;

#[cfg(test)]
mod vectors;

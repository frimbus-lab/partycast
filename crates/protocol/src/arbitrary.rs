//! proptest strategies for the text the specifications accept, for property
//! tests and the server's test factories. `any::<T>()` covers every wire type
//! as well, including values a server refuses.
//!
//! Each strategy transcribes a rule from `docs/spec`, not from the server's
//! code, so a test that feeds one to the server checks the server against
//! the specification.

use proptest::prelude::Strategy;
use proptest::string::string_regex;

/// A character every font draws: a letter, mark, digit, punctuation or
/// symbol that Unicode does not class as default-ignorable, and not the
/// Braille pattern blank, a symbol that draws nothing and that names refuse
/// (joining §2).
const VISIBLE: &str = r"[\p{L}\p{M}\p{N}\p{P}\p{S}--[\p{Default_Ignorable_Code_Point}\u{2800}]]";

/// Joining §2: a trimmed nickname of 1 to 32 characters, at least one of
/// them visible, with no control, format or other invisible characters.
pub fn nickname() -> impl Strategy<Value = String> {
    regex(&format!("{VISIBLE}(({VISIBLE}| ){{0,30}}{VISIBLE})?"))
}

/// Chat §5: channel names follow the nickname rules.
pub fn channel_name() -> impl Strategy<Value = String> {
    nickname()
}

/// Chat §3: 1 to 4000 characters, not blank, with no control characters
/// except tab and line feed. Kept short so that tests stay fast.
pub fn content() -> impl Strategy<Value = String> {
    let text = r"[\t\n\P{Cc}]{0,60}";
    regex(&format!(r"{text}[^\s\p{{Cc}}]{text}"))
}

/// Chat §2: a reaction is 1 to 16 characters without whitespace or control
/// characters, one of which shows as an emoji by default.
pub fn emoji() -> impl Strategy<Value = String> {
    regex(r"[^\s\p{Cc}]{0,7}\p{Emoji_Presentation}[^\s\p{Cc}]{0,7}")
}

fn regex(pattern: &str) -> impl Strategy<Value = String> + use<> {
    string_regex(pattern).unwrap_or_else(|error| panic!("{pattern}: {error}"))
}

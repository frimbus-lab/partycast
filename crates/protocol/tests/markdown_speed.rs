//! The parser takes time linear in its input: the longest message built to
//! defeat a naive parser still parses in a few milliseconds.

use std::time::{Duration, Instant};

use partycast_protocol::markdown::parse;

/// The longest message, in characters.
const LONGEST: usize = 4000;

/// `piece` repeated to the longest message, after `prefix`.
fn filled(prefix: &str, piece: &str) -> String {
    let mut text = prefix.to_owned();
    while text.chars().count() + piece.chars().count() <= LONGEST {
        text.push_str(piece);
    }
    text
}

/// Inputs that make a parser rescan the rest of the line or message.
fn adversarial() -> Vec<String> {
    let mut code = String::new();
    let mut run = 1;
    while code.len() + run < LONGEST {
        code.push_str(&"`".repeat(run));
        code.push(' ');
        run += 1;
    }
    vec![
        filled("https://a", ")"),
        filled("https://a", "()"),
        filled("", "*a "),
        filled("", "**a ~~b ||c _d "),
        filled("", "a*"),
        filled("", "*_~~||"),
        filled("", "<t:1"),
        filled("", "<@1"),
        filled("", "https://"),
        filled("", "\\"),
        filled("", "```a\n"),
        filled("", "> *a\n"),
        filled("`", "a"),
        code,
        backtick_runs(LONGEST),
    ]
}

#[test]
fn every_adversarial_message_parses_quickly() {
    // Generous, so that a loaded CI machine passes: linear parsing takes well
    // under a millisecond in release builds, quadratic parsing tens of them.
    let bound = if cfg!(debug_assertions) {
        Duration::from_millis(100)
    } else {
        Duration::from_millis(20)
    };
    for input in adversarial() {
        assert!(input.chars().count() <= LONGEST);
        let start = Instant::now();
        let blocks = parse(&input);
        let elapsed = start.elapsed();
        assert_ne!(blocks.len(), 0);
        assert!(elapsed < bound, "{elapsed:?} for {:?}…", &input[..20]);
    }
}

/// Backtick runs of every length up to `characters`, with text between: no
/// run but the first of each length closes a code span.
fn backtick_runs(characters: usize) -> String {
    let mut text = String::new();
    let mut run = 1;
    while text.len() + run + 2 <= characters {
        text.push_str(&"`".repeat(run));
        text.push_str("a ");
        run = run % 900 + 1;
    }
    text
}

#[test]
fn parsing_stays_linear_far_beyond_the_message_limit() {
    // 100 times the longest message, with about 900 unmatched runs. Linear
    // parsing takes about 1 ms in release builds and 20 ms in debug ones;
    // rescanning the line for each unmatched run took about 100 ms and
    // seconds.
    let input = backtick_runs(100 * LONGEST);
    let bound = if cfg!(debug_assertions) {
        Duration::from_millis(300)
    } else {
        Duration::from_millis(25)
    };
    let start = Instant::now();
    let blocks = parse(&input);
    let elapsed = start.elapsed();
    assert_eq!(blocks.len(), 1);
    assert!(elapsed < bound, "{elapsed:?}");
}

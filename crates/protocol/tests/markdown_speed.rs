//! The parser takes time linear in its input, even for messages built to
//! defeat a naive parser.
//!
//! Wall-clock bounds cannot hold on a shared CI runner, where one
//! descheduling costs more than a whole parse, so these tests compare the
//! parser with itself: one input `n` times as long as another must parse in
//! about the time of `n` parses of the shorter one, not `n` times that. Both measurements do the same amount of linear work and take about as
//! long, and they alternate, so a busy machine slows both alike; each counts
//! its fastest run.

use std::time::{Duration, Instant};

use partycast_protocol::markdown::parse;

/// The longest message, in characters.
const LONGEST: usize = 4000;

/// How much longer the long input is than the short one.
const SCALE: usize = 16;

/// How much longer one long parse may take than as many short ones as make
/// up its length: about 1 for linear parsing, `SCALE` or more for quadratic.
const MAX_SLOWDOWN: u32 = 4;

/// Runs of each measurement; the fastest counts.
const RUNS: usize = 5;

/// `piece` repeated after `prefix` until adding another would pass
/// `characters`.
fn filled(prefix: &str, piece: &str, characters: usize) -> String {
    let piece_length = piece.chars().count();
    let mut length = prefix.chars().count();
    let mut text = prefix.to_owned();
    while length + piece_length <= characters {
        text.push_str(piece);
        length += piece_length;
    }
    text
}

/// Inputs of about `characters` that make a parser rescan the rest of the
/// line or message.
fn adversarial(characters: usize) -> Vec<String> {
    let patterns: [(&str, &str); 13] = [
        ("https://a", ")"),
        ("https://a", "()"),
        ("", "*a "),
        ("", "**a ~~b ||c _d "),
        ("", "a*"),
        ("", "*_~~||"),
        ("", "<t:1"),
        ("", "<@1"),
        ("", "https://"),
        ("", "\\"),
        ("", "```a\n"),
        ("", "> *a\n"),
        ("`", "a"),
    ];
    let mut inputs: Vec<String> = patterns
        .iter()
        .map(|(prefix, piece)| filled(prefix, piece, characters))
        .collect();
    inputs.push(growing_backtick_runs(characters));
    inputs.push(backtick_runs(characters));
    inputs
}

/// Backtick runs of lengths 1, 2, 3… separated by spaces: none closes another.
fn growing_backtick_runs(characters: usize) -> String {
    let mut code = String::new();
    let mut run = 1;
    while code.len() + run < characters {
        code.push_str(&"`".repeat(run));
        code.push(' ');
        run += 1;
    }
    code
}

/// Backtick runs of every length up to 900, with text between, repeated to
/// `characters`: no run but the first of each length closes a code span.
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

/// How long `inputs` take to parse, one after another.
fn time(inputs: &[&str]) -> Duration {
    let start = Instant::now();
    for input in inputs {
        let blocks = parse(input);
        assert_ne!(blocks.len(), 0);
    }
    start.elapsed()
}

/// Fails if parsing `long`, `times` as long as `short`, takes more than
/// `MAX_SLOWDOWN` times as long as parsing `short` `times` times.
fn assert_linear(short: &str, long: &str, times: usize) {
    let shorts = vec![short; times];
    let (mut long_time, mut shorts_time) = (Duration::MAX, Duration::MAX);
    for _ in 0..RUNS {
        long_time = long_time.min(time(&[long]));
        shorts_time = shorts_time.min(time(&shorts));
    }
    // A timer tick, so that parses measured as zero cannot fail the test.
    let floor = Duration::from_micros(1);
    assert!(
        long_time <= shorts_time.max(floor) * MAX_SLOWDOWN,
        "{long_time:?} for {} characters, {shorts_time:?} for {times} times {} of {:?}…",
        long.chars().count(),
        short.chars().count(),
        short.chars().take(20).collect::<String>(),
    );
}

#[test]
fn every_adversarial_message_parses_in_linear_time() {
    let messages = adversarial(LONGEST);
    let longer = adversarial(LONGEST * SCALE);
    for (message, long) in messages.iter().zip(&longer) {
        assert!(message.chars().count() <= LONGEST);
        assert_linear(message, long, SCALE);
    }
}

#[test]
fn parsing_stays_linear_far_beyond_the_message_limit() {
    // 100 times the longest message, with about 900 unmatched runs, against
    // a quarter of the longest message, with about 45. Rescanning the line
    // for each unmatched run made the long one take seconds, many times as
    // long as the 400 short ones.
    let long = backtick_runs(100 * LONGEST);
    assert_eq!(parse(&long).len(), 1);
    assert_linear(&backtick_runs(LONGEST / 4), &long, 400);
}

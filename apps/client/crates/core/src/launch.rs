//! The command line of the preview.

/// How many messages the demo channel has unless `--demo-messages` says otherwise.
pub const DEFAULT_DEMO_MESSAGES: usize = 10_000;

/// The most messages `--demo-messages` takes, so a typo cannot exhaust memory.
pub const MAX_DEMO_MESSAGES: usize = 1_000_000;

/// What the command line asked for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Options {
    pub demo_messages: usize,
    /// Scroll the demo list end to end, write a report and exit.
    pub bench_scroll: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            demo_messages: DEFAULT_DEMO_MESSAGES,
            bench_scroll: false,
        }
    }
}

/// How to run the preview, for `--help` and for a refused command line.
pub const USAGE: &str = "Usage: partycast-client [--demo-messages N] [--bench-scroll]";

impl Options {
    /// The options `args` (without the program name) give.
    ///
    /// # Errors
    ///
    /// When an argument is not one of the above, or `--demo-messages` has no
    /// number from 0 to [`MAX_DEMO_MESSAGES`] after it.
    pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Self, String> {
        let mut options = Self::default();
        let mut args = args.into_iter();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--bench-scroll" => options.bench_scroll = true,
                "--demo-messages" => options.demo_messages = count(args.next())?,
                other => return Err(format!("unknown argument {other:?}. {USAGE}")),
            }
        }
        Ok(options)
    }
}

fn count(value: Option<String>) -> Result<usize, String> {
    let refused = || format!("--demo-messages takes a number from 0 to {MAX_DEMO_MESSAGES}");
    let value = value.ok_or_else(refused)?;
    match value.parse::<usize>() {
        Ok(count) if count <= MAX_DEMO_MESSAGES => Ok(count),
        _ => Err(refused()),
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::{MAX_DEMO_MESSAGES, Options};

    fn parse(args: &[&str]) -> Result<Options, String> {
        Options::parse(args.iter().map(|arg| (*arg).to_owned()))
    }

    #[test]
    fn no_arguments_give_the_defaults() {
        assert_eq!(parse(&[]), Ok(Options::default()));
    }

    #[test]
    fn a_missing_or_unknown_argument_is_refused() {
        assert!(parse(&["--demo-messages"]).is_err());
        assert!(parse(&["--demo-messages", "ten"]).is_err());
        assert!(parse(&["--demo-messages", "-1"]).is_err());
        assert!(parse(&["--fast"]).is_err());
    }

    proptest! {
        #[test]
        fn any_count_in_range_is_taken(count in 0..=MAX_DEMO_MESSAGES, bench: bool) {
            let count_text = count.to_string();
            let mut args = vec!["--demo-messages", count_text.as_str()];
            if bench {
                args.insert(0, "--bench-scroll");
            }
            prop_assert_eq!(parse(&args), Ok(Options { demo_messages: count, bench_scroll: bench }));
        }

        #[test]
        fn a_count_above_the_limit_is_refused(count in MAX_DEMO_MESSAGES + 1..usize::MAX) {
            prop_assert!(parse(&["--demo-messages", &count.to_string()]).is_err());
        }
    }
}

//! The server's log: plain text on stderr, filtered by `RUST_LOG`.

use tracing::Level;
use tracing_subscriber::filter::Targets;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

/// Starts logging to stderr, so that commands like `invite create` print
/// only their result on stdout.
pub fn init() {
    let value = std::env::var("RUST_LOG").ok();
    let filter = filter(value.as_deref());
    tracing_subscriber::registry()
        .with(filter.clone().unwrap_or_else(default_filter))
        .with(tracing_subscriber::fmt::layer().with_writer(std::io::stderr))
        .init();
    if filter.is_none() {
        tracing::warn!("RUST_LOG is not a log filter; logging at `info`");
    }
}

/// What `value` selects: a level (`debug`), or `target=level` pairs
/// separated by commas (`info,partycast_server::realtime=trace`); `info` when
/// it is unset or empty. `None` when it is neither.
fn filter(value: Option<&str>) -> Option<Targets> {
    match value.map(str::trim) {
        None | Some("") => Some(default_filter()),
        Some(directives) => directives.parse().ok(),
    }
}

fn default_filter() -> Targets {
    Targets::new().with_default(Level::INFO)
}

#[cfg(test)]
mod tests {
    use rstest::rstest;

    use super::*;

    const ELSEWHERE: &str = "hyper::proto";
    const REALTIME: &str = "partycast_server::realtime";

    #[rstest]
    #[case::unset(None)]
    #[case::empty(Some(""))]
    #[case::blank(Some("  "))]
    fn logs_at_info_without_a_filter(#[case] value: Option<&str>) {
        let filter = filter(value).unwrap();
        assert!(filter.would_enable(ELSEWHERE, &Level::INFO));
        assert!(!filter.would_enable(ELSEWHERE, &Level::DEBUG));
    }

    #[test]
    fn a_level_applies_to_every_target() {
        let filter = filter(Some("debug")).unwrap();
        assert!(filter.would_enable(ELSEWHERE, &Level::DEBUG));
        assert!(!filter.would_enable(ELSEWHERE, &Level::TRACE));
    }

    #[test]
    fn a_target_takes_its_own_level() {
        let filter = filter(Some("warn,partycast_server::realtime=trace")).unwrap();
        assert!(filter.would_enable(REALTIME, &Level::TRACE));
        assert!(filter.would_enable(ELSEWHERE, &Level::WARN));
        assert!(!filter.would_enable(ELSEWHERE, &Level::INFO));
    }

    #[test]
    fn a_value_that_is_no_filter_is_refused() {
        assert!(filter(Some("partycast_server=very-loud")).is_none());
    }
}

//! Prints the SDK's log messages on stderr, so a warning such as "the requested
//! encoder is not available" shows during a run. stdout stays for the samples.

use log::{Level, Log, Metadata, Record};

struct Stderr {
    level: Level,
}

impl Log for Stderr {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        metadata.level() <= self.level
    }

    fn log(&self, record: &Record<'_>) {
        if self.enabled(record.metadata()) {
            eprintln!("{} {}: {}", record.level(), record.target(), record.args());
        }
    }

    fn flush(&self) {}
}

/// Sends warnings and errors to stderr, and informational messages too when
/// `verbose`. The SDK removes tokens from the addresses it logs.
pub fn install(verbose: bool) {
    let level = if verbose { Level::Info } else { Level::Warn };
    // Installed once for the life of the process, so leaking it is its lifetime.
    let logger: &'static Stderr = Box::leak(Box::new(Stderr { level }));
    if log::set_logger(logger).is_ok() {
        log::set_max_level(level.to_level_filter());
    }
}

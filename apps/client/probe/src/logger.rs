//! Prints the SDK's log messages on stderr, so a warning such as "the requested
//! encoder is not available" shows during a run. stdout stays for the samples.
//! libwebrtc's own warnings are many and routine (codec lists, sockets), so
//! only its errors show unless `--verbose` is given.

use log::{Level, Log, Metadata, Record};

struct Stderr {
    level: Level,
    verbose: bool,
}

impl Log for Stderr {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        let quiet = !self.verbose && metadata.target().starts_with("libwebrtc");
        metadata.level() <= if quiet { Level::Error } else { self.level }
    }

    fn log(&self, record: &Record<'_>) {
        if self.enabled(record.metadata()) {
            eprintln!("{} {}: {}", record.level(), record.target(), record.args());
        }
    }

    fn flush(&self) {}
}

/// Sends the SDK's warnings and errors to stderr, and informational messages
/// and libwebrtc's warnings too when `verbose`. The SDK removes tokens from the
/// addresses it logs.
pub fn install(verbose: bool) {
    let level = if verbose { Level::Info } else { Level::Warn };
    // Installed once for the life of the process, so leaking it is its lifetime.
    let logger: &'static Stderr = Box::leak(Box::new(Stderr { level, verbose }));
    if log::set_logger(logger).is_ok() {
        log::set_max_level(level.to_level_filter());
    }
}

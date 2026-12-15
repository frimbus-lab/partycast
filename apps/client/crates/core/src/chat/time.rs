//! Times as the reader sees them: time tokens (`docs/spec/chat.md` §6.2 rule 4) and
//! message times, in a time zone the caller gives, relative to a "now" the caller
//! gives. Nothing here reads a clock, so the same inputs always give the same text.
//!
//! The Electron client formats with `Intl` in the reader's locale. This preview has
//! no locale data yet, so it uses one day-month-year English form for everyone.

use jiff::Timestamp;
use jiff::tz::TimeZone;
use partycast_protocol::markdown::TimeStyle;

/// Formats times in one time zone, relative to one moment.
#[derive(Clone, Debug)]
pub struct Times {
    zone: TimeZone,
    now: i64,
}

/// Units for relative times, largest first, with their length in seconds, as the
/// Electron client counts them.
const UNITS: [(&str, i64); 7] = [
    ("year", 365 * 24 * 3600),
    ("month", 30 * 24 * 3600),
    ("week", 7 * 24 * 3600),
    ("day", 24 * 3600),
    ("hour", 3600),
    ("minute", 60),
    ("second", 1),
];

impl Times {
    /// Times in `zone`, with `now` in Unix seconds as the moment relative times count
    /// from.
    pub fn new(zone: TimeZone, now: i64) -> Self {
        Self { zone, now }
    }

    /// The text a time token shows. A time outside the range a calendar can show
    /// stays as it was written.
    pub fn token(&self, unix: u64, style: TimeStyle) -> String {
        let Some(zoned) = self.zoned(unix) else {
            return format!("<t:{unix}:{}>", letter(style));
        };
        let pattern = match style {
            TimeStyle::ShortTime => "%H:%M",
            TimeStyle::LongTime => "%H:%M:%S",
            TimeStyle::ShortDate => "%d/%m/%Y",
            TimeStyle::LongDate => "%-d %B %Y",
            TimeStyle::ShortDateTime => "%-d %B %Y %H:%M",
            TimeStyle::LongDateTime => "%A, %-d %B %Y %H:%M",
            TimeStyle::Relative => return self.relative(unix),
        };
        zoned.strftime(pattern).to_string()
    }

    /// When a message was written, as its group's header shows it.
    pub fn message(&self, unix: u64) -> String {
        self.zoned(unix).map_or_else(
            || unix.to_string(),
            |zoned| zoned.strftime("%d/%m/%Y %H:%M").to_string(),
        )
    }

    fn zoned(&self, unix: u64) -> Option<jiff::Zoned> {
        let second = i64::try_from(unix).ok()?;
        Some(
            Timestamp::from_second(second)
                .ok()?
                .to_zoned(self.zone.clone()),
        )
    }

    fn relative(&self, unix: u64) -> String {
        let seconds = i64::try_from(unix)
            .unwrap_or(i64::MAX)
            .saturating_sub(self.now);
        let (name, length) = UNITS
            .into_iter()
            .find(|(_, length)| seconds.abs() >= *length)
            .unwrap_or(("second", 1));
        let count = seconds / length;
        let plural = if count.abs() == 1 { "" } else { "s" };
        match count {
            0 => "now".to_owned(),
            future if future > 0 => format!("in {future} {name}{plural}"),
            past => format!("{} {name}{plural} ago", past.abs()),
        }
    }
}

/// The letter that names `style` in a token.
fn letter(style: TimeStyle) -> char {
    match style {
        TimeStyle::ShortTime => 't',
        TimeStyle::LongTime => 'T',
        TimeStyle::ShortDate => 'd',
        TimeStyle::LongDate => 'D',
        TimeStyle::ShortDateTime => 'f',
        TimeStyle::LongDateTime => 'F',
        TimeStyle::Relative => 'R',
    }
}

//! A run's per-second samples: the JSON line printed for each second, the
//! report file written at the end, and the short summary for a person.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::fs::OpenOptions;
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::summary::{Summary, summarize};
use crate::utc::Utc;

/// What one stream (a share, a watched track, the probe's own process) showed
/// in one second: numbers, and names such as the encoder's.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Sample {
    pub metrics: BTreeMap<String, f64>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub labels: BTreeMap<String, String>,
}

impl Sample {
    /// Records `value` as `name`, when there is a finite value.
    pub fn metric(&mut self, name: &str, value: Option<f64>) {
        if let Some(value) = value.filter(|value| value.is_finite()) {
            self.metrics.insert(name.to_owned(), value);
        }
    }

    /// Records `value` as `name`, when it is not empty.
    pub fn label(&mut self, name: &str, value: &str) {
        if !value.is_empty() {
            self.labels.insert(name.to_owned(), value.to_owned());
        }
    }
}

/// Everything recorded for one stream, with each metric summarized and each
/// label's distinct values.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct StreamReport {
    pub summary: BTreeMap<String, Summary>,
    pub labels: BTreeMap<String, BTreeSet<String>>,
    pub samples: Vec<TimedSample>,
}

/// A sample and the second of the run it was taken in, from 1.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TimedSample {
    pub second: u32,
    #[serde(flatten)]
    pub sample: Sample,
}

/// The samples of a run so far.
#[derive(Debug, Default)]
pub struct Recorder {
    streams: BTreeMap<String, Vec<TimedSample>>,
    seconds: u32,
}

/// The line printed for one second.
#[derive(Serialize)]
struct Line<'a> {
    second: u32,
    streams: &'a BTreeMap<String, Sample>,
}

impl Recorder {
    /// Keeps the samples of `second` and returns them as one line of JSON.
    pub fn record(&mut self, second: u32, samples: BTreeMap<String, Sample>) -> String {
        let line = line(second, &samples);
        self.seconds = self.seconds.max(second);
        for (stream, sample) in samples {
            self.streams
                .entry(stream)
                .or_default()
                .push(TimedSample { second, sample });
        }
        line
    }

    /// The last second recorded.
    pub fn seconds(&self) -> u32 {
        self.seconds
    }

    /// Each stream's samples with their summary.
    pub fn into_streams(self) -> BTreeMap<String, StreamReport> {
        self.streams
            .into_iter()
            .map(|(name, samples)| (name, report(samples)))
            .collect()
    }
}

/// One second's samples as one line of JSON.
pub fn line(second: u32, samples: &BTreeMap<String, Sample>) -> String {
    serde_json::to_string(&Line {
        second,
        streams: samples,
    })
    .expect("samples serialize to JSON")
}

fn report(samples: Vec<TimedSample>) -> StreamReport {
    let mut values: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    let mut labels: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for timed in &samples {
        for (name, value) in &timed.sample.metrics {
            values.entry(name.clone()).or_default().push(*value);
        }
        for (name, value) in &timed.sample.labels {
            labels
                .entry(name.clone())
                .or_default()
                .insert(value.clone());
        }
    }
    let summary = values
        .into_iter()
        .filter_map(|(name, values)| Some((name, summarize(&values)?)))
        .collect();
    StreamReport {
        summary,
        labels,
        samples,
    }
}

/// The short summary of a report for a person: each stream's metrics as median
/// and 5th to 95th percentile, and the names seen.
pub fn human_summary(streams: &BTreeMap<String, StreamReport>) -> String {
    let mut text = String::new();
    for (name, stream) in streams {
        let _ = writeln!(text, "{name}:");
        for (metric, summary) in &stream.summary {
            let _ = writeln!(
                text,
                "  {metric:<34} median {:>12.2}   p5 {:>12.2}   p95 {:>12.2}",
                summary.median, summary.p5, summary.p95
            );
        }
        for (label, values) in &stream.labels {
            let values: Vec<&str> = values.iter().map(String::as_str).collect();
            let _ = writeln!(text, "  {label:<34} {}", values.join(", "));
        }
    }
    text
}

/// The name of a report file: `probe-<command>-<UTC time>.json`.
pub fn file_name(command: &str, started: Utc, attempt: u32) -> String {
    let suffix = if attempt == 0 {
        String::new()
    } else {
        format!("-{}", attempt + 1)
    };
    format!("probe-{command}-{}{suffix}.json", started.compact())
}

/// Writes `report` as pretty JSON into `directory`, never over an earlier file:
/// a run in the same second as another gets a numbered name.
///
/// # Errors
/// When the file cannot be created or written.
pub fn write_report(
    directory: &Path,
    command: &str,
    started: Utc,
    report: &impl Serialize,
) -> io::Result<PathBuf> {
    let json = serde_json::to_vec_pretty(report).map_err(io::Error::other)?;
    for attempt in 0..100 {
        let path = directory.join(file_name(command, started, attempt));
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                file.write_all(&json)?;
                file.write_all(b"\n")?;
                return Ok(path);
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "a hundred reports in one second",
    ))
}

#[cfg(test)]
mod tests;

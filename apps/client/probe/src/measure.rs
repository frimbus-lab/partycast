//! `measure`: the processor time and memory of every process with a given name,
//! and of their children, once a second. It measures the Electron client
//! (`PartyCast`) and later the Rust client the same way, with no LiveKit.

use std::collections::{BTreeMap, BTreeSet};

use crate::ProbeError;
use crate::cli::MeasureArgs;
use crate::run::{Report, Run};
use crate::system::{Sampler, Scope};
use crate::ticker::Ticker;

/// A process as the group is chosen from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcessRow {
    pub pid: u32,
    pub parent: Option<u32>,
    pub name: String,
    /// The executable's file name, when the system tells it. On Linux a
    /// process can rename itself (Node.js shows as `node-MainThread`), but its
    /// executable keeps its name.
    pub executable: Option<String>,
}

impl ProcessRow {
    fn is(&self, wanted: &str) -> bool {
        matches(&self.name, wanted)
            || self
                .executable
                .as_deref()
                .is_some_and(|executable| matches(executable, wanted))
    }
}

/// Whether a process called `name` is the one asked for as `wanted`: equal
/// apart from letter case and a Windows `.exe`.
pub fn matches(name: &str, wanted: &str) -> bool {
    without_exe(name).eq_ignore_ascii_case(without_exe(wanted))
}

fn without_exe(name: &str) -> &str {
    let split = name.len().saturating_sub(4);
    match (name.get(..split), name.get(split..)) {
        (Some(stem), Some(extension)) if extension.eq_ignore_ascii_case(".exe") => stem,
        _ => name,
    }
}

/// The processes named `wanted` and all their descendants. Electron runs its
/// renderers and its GPU process as children of the main one, and on macOS
/// names them differently, so children count whatever their name.
pub fn group(rows: &[ProcessRow], wanted: &str) -> BTreeSet<u32> {
    let mut children: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
    for row in rows {
        if let Some(parent) = row.parent {
            children.entry(parent).or_default().push(row.pid);
        }
    }
    let mut members = BTreeSet::new();
    let mut pending: Vec<u32> = rows
        .iter()
        .filter(|row| row.is(wanted))
        .map(|row| row.pid)
        .collect();
    while let Some(pid) = pending.pop() {
        if members.insert(pid) {
            pending.extend(children.get(&pid).into_iter().flatten().copied());
        }
    }
    members
}

/// Runs `measure`.
///
/// # Errors
/// When `sysinfo` does not support this system.
pub async fn run(args: MeasureArgs) -> Result<Report, ProbeError> {
    let mut sampler =
        Sampler::new(Scope::All).map_err(|error| ProbeError::System(error.to_string()))?;
    let mut run = Run::start("measure", args.seconds, &args);
    let mut ticker = Ticker::new(args.seconds);
    let mut seen = false;
    while let Some((second, _)) = ticker.next().await {
        sampler.refresh();
        let group = group(&sampler.rows(), &args.process);
        seen |= !group.is_empty();
        let sample = sampler.sample(&group);
        run.record(second, BTreeMap::from([(args.process.clone(), sample)]));
    }
    if !seen {
        run.note(format!("no process named {} was running", args.process));
    }
    Ok(run.finish())
}

#[cfg(test)]
mod tests;

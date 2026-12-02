//! What `doctor` and `probe` find: one line per check, pass, warn, fail or
//! skip, with a plain sentence and the fix; as text to paste into an issue,
//! or JSON for scripts. Never with a secret in it.

use std::fmt::Write as _;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Pass,
    Warn,
    Fail,
    Skip,
}

/// The result of one check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Finding {
    pub check: String,
    pub status: Status,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
}

impl Finding {
    pub fn pass(check: &str, message: impl Into<String>) -> Self {
        Self::new(check, Status::Pass, message, None)
    }

    pub fn warn(check: &str, message: impl Into<String>, fix: impl Into<String>) -> Self {
        Self::new(check, Status::Warn, message, Some(fix.into()))
    }

    pub fn fail(check: &str, message: impl Into<String>, fix: impl Into<String>) -> Self {
        Self::new(check, Status::Fail, message, Some(fix.into()))
    }

    pub fn skip(check: &str, message: impl Into<String>) -> Self {
        Self::new(check, Status::Skip, message, None)
    }

    fn new(check: &str, status: Status, message: impl Into<String>, fix: Option<String>) -> Self {
        Self {
            check: check.to_owned(),
            status,
            message: message.into(),
            fix,
        }
    }
}

/// Every finding of one run.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Report {
    pub version: String,
    pub findings: Vec<Finding>,
}

impl Report {
    pub fn new() -> Self {
        Self {
            version: crate::updates::version::CURRENT.to_owned(),
            findings: Vec::new(),
        }
    }

    pub fn add(&mut self, finding: Finding) {
        self.findings.push(finding);
    }

    pub fn failed(&self) -> bool {
        self.findings
            .iter()
            .any(|finding| finding.status == Status::Fail)
    }

    /// Replaces every occurrence of each of `secrets` in the report, in
    /// case an error message quoted one.
    pub fn redact(&mut self, secrets: &[String]) {
        let secrets: Vec<&String> = secrets.iter().filter(|secret| secret.len() >= 4).collect();
        let clean = |text: &mut String| {
            for secret in &secrets {
                if text.contains(secret.as_str()) {
                    *text = text.replace(secret.as_str(), "<redacted>");
                }
            }
        };
        for finding in &mut self.findings {
            clean(&mut finding.message);
            if let Some(fix) = &mut finding.fix {
                clean(fix);
            }
        }
    }

    /// The report as text.
    pub fn text(&self) -> String {
        let mut text = format!("partycast-server {}\n", self.version);
        for finding in &self.findings {
            let label = match finding.status {
                Status::Pass => "pass",
                Status::Warn => "WARN",
                Status::Fail => "FAIL",
                Status::Skip => "skip",
            };
            let _ = writeln!(text, "{label:<5}{:<13}{}", finding.check, finding.message);
            if let Some(fix) = &finding.fix {
                let _ = writeln!(text, "{:18}fix: {fix}", "");
            }
        }
        let count = |status| self.findings.iter().filter(|f| f.status == status).count();
        let _ = write!(
            text,
            "{} passed, {} warnings, {} failed, {} skipped",
            count(Status::Pass),
            count(Status::Warn),
            count(Status::Fail),
            count(Status::Skip)
        );
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failure_fails_the_report() {
        let mut report = Report::new();
        report.add(Finding::pass("config", "valid"));
        report.add(Finding::warn("backups", "none yet", "wait a day"));
        assert!(!report.failed());
        report.add(Finding::fail("disk", "full", "free space"));
        assert!(report.failed());
        let text = report.text();
        assert!(text.contains("FAIL disk"), "{text}");
        assert!(text.contains("fix: wait a day"), "{text}");
        assert!(
            text.ends_with("1 passed, 1 warnings, 1 failed, 0 skipped"),
            "{text}"
        );
    }

    #[test]
    fn redacts_secrets_anywhere() {
        let mut report = Report::new();
        report.add(Finding::fail(
            "livekit",
            "secret hunter2-throwaway is short",
            "not hunter2-throwaway",
        ));
        report.redact(&["hunter2-throwaway".into(), "a".into()]);
        let json = serde_json::to_string(&report).unwrap();
        assert!(!json.contains("hunter2"), "{json}");
        assert!(json.contains("<redacted>"));
    }
}

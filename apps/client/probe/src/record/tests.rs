use proptest::prelude::*;
use serde_json::Value;

use super::*;

fn sample(metrics: &[(&str, f64)], labels: &[(&str, &str)]) -> Sample {
    let mut sample = Sample::default();
    for (name, value) in metrics {
        sample.metric(name, Some(*value));
    }
    for (name, value) in labels {
        sample.label(name, value);
    }
    sample
}

#[test]
fn empty_and_unknown_values_are_left_out() {
    let mut sample = Sample::default();
    sample.metric("absent", None);
    sample.metric("nan", Some(f64::NAN));
    sample.label("empty", "");
    assert_eq!(sample, Sample::default());
}

#[test]
fn a_line_is_one_line_of_json_with_every_stream() {
    let samples = BTreeMap::from([
        (
            "share".to_owned(),
            sample(&[("fps", 60.0)], &[("encoder", "OpenH264")]),
        ),
        ("process".to_owned(), sample(&[("cpu_percent", 12.5)], &[])),
    ]);
    let line = line(3, &samples);
    assert!(!line.contains('\n'));
    let parsed: Value = serde_json::from_str(&line).unwrap();
    assert_eq!(parsed["second"], 3);
    assert_eq!(parsed["streams"]["share"]["metrics"]["fps"], 60.0);
    assert_eq!(parsed["streams"]["share"]["labels"]["encoder"], "OpenH264");
    assert_eq!(parsed["streams"]["process"]["metrics"]["cpu_percent"], 12.5);
}

#[test]
fn file_names_are_numbered_after_the_first() {
    let started = Utc::from_unix(1_797_368_462);
    assert_eq!(
        file_name("watch", started, 0),
        "probe-watch-20261215T210102Z.json"
    );
    assert_eq!(
        file_name("watch", started, 1),
        "probe-watch-20261215T210102Z-2.json"
    );
}

#[test]
fn a_second_report_in_the_same_second_does_not_replace_the_first() {
    let directory =
        std::env::temp_dir().join(format!("partycast-probe-test-{}", std::process::id()));
    std::fs::create_dir_all(&directory).unwrap();
    let started = Utc::from_unix(1_797_368_462);
    let first = write_report(&directory, "share", started, &"first").unwrap();
    let second = write_report(&directory, "share", started, &"second").unwrap();
    assert_ne!(first, second);
    assert_eq!(std::fs::read_to_string(&first).unwrap(), "\"first\"\n");
    assert_eq!(std::fs::read_to_string(&second).unwrap(), "\"second\"\n");
    std::fs::remove_dir_all(&directory).unwrap();
}

proptest! {
    #[test]
    fn a_report_keeps_every_sample_and_summarizes_each_metric(
        runs in prop::collection::vec((0.0..1e6f64, prop::option::of(0.0..100.0f64), "[A-Za-z]{0,6}"), 1..40),
    ) {
        let mut recorder = Recorder::default();
        for (second, (always, sometimes, encoder)) in (1u32..).zip(&runs) {
            let mut sample = sample(&[("always", *always)], &[("encoder", encoder)]);
            sample.metric("sometimes", *sometimes);
            recorder.record(second, BTreeMap::from([("share".to_owned(), sample)]));
        }
        prop_assert_eq!(recorder.seconds(), u32::try_from(runs.len()).unwrap());
        let streams = recorder.into_streams();
        let share = &streams["share"];
        prop_assert_eq!(share.samples.len(), runs.len());
        prop_assert_eq!(share.summary["always"].count, runs.len());
        let sometimes = runs.iter().filter(|run| run.1.is_some()).count();
        prop_assert_eq!(share.summary.get("sometimes").map_or(0, |summary| summary.count), sometimes);
        let encoders: BTreeSet<String> =
            runs.iter().map(|run| run.2.clone()).filter(|name| !name.is_empty()).collect();
        prop_assert_eq!(share.labels.get("encoder").cloned().unwrap_or_default(), encoders);
        let text = human_summary(&streams);
        prop_assert!(text.contains("share:") && text.contains("always"));
    }
}

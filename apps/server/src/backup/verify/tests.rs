use std::collections::BTreeMap;

use super::*;
use crate::archive::Manifest;
use crate::doctor::report::Status;

fn manifest(schema_version: u32) -> Manifest {
    Manifest {
        format_version: 1,
        software: "partycast-server".into(),
        software_version: "0.4.0".into(),
        schema_version,
        fingerprint: "pc1-x".into(),
        created_at: 1_795_696_496,
        records: BTreeMap::new(),
        files: Vec::new(),
    }
}

fn verified(schema_version: u32) -> Verified {
    Verified {
        manifest: manifest(schema_version),
        bytes: 3 * 1024 * 1024,
        members: Some(4),
        channels: None,
        messages: Some(0),
    }
}

#[test]
fn a_sound_backup_says_when_it_was_taken_and_what_it_holds() {
    let found = report(&Ok(verified(12)), 12);
    assert!(!found.failed());
    let text = found.text();
    for expected in [
        "3145728 bytes (3.0 MiB)",
        "2026-11-26 12:34:56 UTC by partycast-server 0.4.0",
        "schema version 12",
        "; 4 members; 0 messages",
        "can restore it",
    ] {
        assert!(text.contains(expected), "{expected}: {text}");
    }
    assert!(!text.contains("channels"), "{text}");
}

#[test]
fn an_older_schema_restores_and_a_newer_one_names_the_release() {
    assert_eq!(
        report(&Ok(verified(3)), 12).findings[3].status,
        Status::Pass
    );
    let newer = report(&Ok(verified(13)), 12);
    let restore = &newer.findings[3];
    assert_eq!(restore.status, Status::Fail);
    assert!(restore.message.contains("13"), "{restore:?}");
    assert_eq!(
        restore.fix.as_deref(),
        Some("restore it with partycast-server 0.4.0 or newer")
    );
}

#[test]
fn every_problem_fails_with_its_own_check_and_fix() {
    let problems = [
        (Problem::Unreadable(anyhow::anyhow!("gone")), "archive"),
        (Problem::WrongPassphrase, "passphrase"),
        (Problem::NotArchive(anyhow::anyhow!("text")), "archive"),
        (Problem::Truncated, "archive"),
        (Problem::Damaged(anyhow::anyhow!("bad chunk")), "archive"),
        (Problem::Contents(anyhow::anyhow!("bad blob")), "contents"),
    ];
    let mut fixes = Vec::new();
    for (problem, check) in problems {
        let found = report(&Err(problem), 12);
        assert!(found.failed());
        assert_eq!(found.findings.len(), 1);
        assert_eq!(found.findings[0].check, check);
        fixes.push(found.findings[0].fix.clone().unwrap());
    }
    fixes.dedup();
    assert_eq!(fixes.len(), 5, "damaged archives and contents share a fix");
}

#[test]
fn sizes_read_in_binary_units() {
    assert_eq!(size(512), "512 bytes");
    assert_eq!(size(2048), "2048 bytes (2.0 KiB)");
    assert_eq!(size(5 << 40), "5497558138880 bytes (5.0 TiB)");
}

#[test]
fn a_stopped_input_fails_instead_of_retrying() {
    let stop = Arc::new(AtomicBool::new(false));
    let mut input = Stoppable {
        inner: Box::new(&b"abc"[..]),
        stop: Arc::clone(&stop),
    };
    let mut buffer = [0_u8; 2];
    assert_eq!(input.read(&mut buffer).unwrap(), 2);
    stop.store(true, Ordering::Relaxed);
    let error = input.read(&mut buffer).unwrap_err();
    assert_ne!(error.kind(), io::ErrorKind::Interrupted);
}

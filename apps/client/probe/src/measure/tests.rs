use proptest::prelude::*;

use super::*;

fn row(pid: u32, parent: Option<u32>, name: &str) -> ProcessRow {
    ProcessRow {
        pid,
        parent,
        name: name.to_owned(),
        executable: None,
    }
}

#[test]
fn names_match_without_case_or_exe() {
    assert!(matches("PartyCast.exe", "PartyCast"));
    assert!(matches("partycast", "PartyCast.EXE"));
    assert!(matches("PartyCast", "partycast"));
    assert!(!matches("PartyCast Helper (GPU)", "PartyCast"));
    assert!(!matches(".exe", "x"));
    assert!(matches("ü.exe", "ü"));
}

#[test]
fn an_electron_tree_is_one_group() {
    let rows = [
        row(1, None, "launchd"),
        row(10, Some(1), "PartyCast"),
        row(11, Some(10), "PartyCast Helper (GPU)"),
        row(12, Some(10), "PartyCast Helper (Renderer)"),
        row(13, Some(12), "crashpad_handler"),
        row(20, Some(1), "Discord"),
    ];
    assert_eq!(group(&rows, "partycast"), BTreeSet::from([10, 11, 12, 13]));
    assert_eq!(group(&rows, "nothing"), BTreeSet::new());
}

#[test]
fn a_renamed_process_is_found_by_its_executable() {
    let renamed = ProcessRow {
        executable: Some("node".into()),
        ..row(5, None, "node-MainThread")
    };
    assert_eq!(group(&[renamed], "node"), BTreeSet::from([5]));
}

#[test]
fn a_cycle_of_parents_ends() {
    let rows = [row(1, Some(2), "a"), row(2, Some(1), "b")];
    assert_eq!(group(&rows, "a"), BTreeSet::from([1, 2]));
}

/// Random process trees: each process's parent is an earlier process or none.
fn trees() -> impl Strategy<Value = Vec<ProcessRow>> {
    prop::collection::vec(
        (
            any::<prop::sample::Index>(),
            any::<bool>(),
            prop::bool::weighted(0.2),
        ),
        1..60,
    )
    .prop_map(|specs| {
        specs
            .iter()
            .enumerate()
            .map(|(index, (parent, rooted, named))| {
                let pid = u32::try_from(index).unwrap() + 100;
                let parent = (index > 0 && !rooted)
                    .then(|| u32::try_from(parent.index(index)).unwrap() + 100);
                row(pid, parent, if *named { "Target.exe" } else { "other" })
            })
            .collect()
    })
}

proptest! {
    #[test]
    fn a_group_is_the_named_processes_and_all_their_descendants(rows in trees()) {
        let members = group(&rows, "target");
        for row in &rows {
            let named = row.is("target");
            let parent_in = row.parent.is_some_and(|parent| members.contains(&parent));
            prop_assert_eq!(members.contains(&row.pid), named || parent_in, "{:?}", row);
        }
    }
}

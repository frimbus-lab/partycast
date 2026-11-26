//! Presence aggregation against `docs/spec/realtime.md` §4, compared with a
//! model that keeps every member's connections in a plain list.

use partycast_protocol::{ClientStatus, PresenceStatus};
use proptest::prelude::*;

use super::*;

/// One member's connections and their statuses, in the model.
type Connections = Vec<(u64, PresenceStatus)>;

#[derive(Debug, Clone, Copy)]
enum Step {
    Connect(usize),
    /// A report from the member's `n`th connection, if it has one.
    Report(usize, usize, ClientStatus),
    Disconnect(usize, usize),
}

fn step() -> impl Strategy<Value = Step> {
    let member = 0..3_usize;
    prop_oneof![
        member.clone().prop_map(Step::Connect),
        (member.clone(), 0..10_usize, any::<ClientStatus>())
            .prop_map(|(member, n, status)| Step::Report(member, n, status)),
        (member, 0..10_usize).prop_map(|(member, n)| Step::Disconnect(member, n)),
    ]
}

/// The model's status of a member with `connections`.
fn status(connections: &Connections) -> PresenceStatus {
    let has = |wanted| connections.iter().any(|&(_, status)| status == wanted);
    if has(PresenceStatus::Online) {
        PresenceStatus::Online
    } else if has(PresenceStatus::Idle) {
        PresenceStatus::Idle
    } else {
        PresenceStatus::Offline
    }
}

/// Edits the model and returns the member's new status if it changed.
fn change(
    connections: &mut Connections,
    edit: impl FnOnce(&mut Connections),
) -> Option<PresenceStatus> {
    let before = status(connections);
    edit(connections);
    let after = status(connections);
    (after != before).then_some(after)
}

/// Opens a connection in both, checking that they agree.
fn connect(
    presences: &mut Presences,
    connections: &mut Connections,
    member: u64,
) -> Result<(), TestCaseError> {
    let full = connections.len() == MAX_CONNECTIONS;
    let Some((connection, actual)) = presences.connect(member) else {
        prop_assert!(full);
        return Ok(());
    };
    let expected = change(connections, |c| {
        c.push((connection, PresenceStatus::Online));
    });
    prop_assert_eq!((full, expected), (false, actual));
    Ok(())
}

/// Applies a step to both, checking that they report the same change.
fn apply(
    presences: &mut Presences,
    model: &mut [Connections; 3],
    step: Step,
) -> Result<(), TestCaseError> {
    let (member, n) = match step {
        Step::Connect(member) => return connect(presences, &mut model[member], member as u64),
        Step::Report(member, n, _) | Step::Disconnect(member, n) => (member, n),
    };
    let connections = &mut model[member];
    let Some(&(connection, _)) = connections.get(n) else {
        return Ok(());
    };
    let (expected, actual) = if let Step::Report(.., status) = step {
        let expected = change(connections, |c| match status {
            ClientStatus::Online => c[n].1 = PresenceStatus::Online,
            ClientStatus::Idle => c[n].1 = PresenceStatus::Idle,
            ClientStatus::Unknown => {}
        });
        (
            expected,
            presences.report(member as u64, connection, status),
        )
    } else {
        let expected = change(connections, |c| {
            c.remove(n);
        });
        (expected, presences.disconnect(member as u64, connection))
    };
    prop_assert_eq!(expected, actual);
    Ok(())
}

proptest! {
    #[test]
    fn statuses_follow_the_most_active_connection(steps in prop::collection::vec(step(), 0..80)) {
        let mut presences = Presences::default();
        let mut model: [Connections; 3] = Default::default();
        for step in steps {
            apply(&mut presences, &mut model, step)?;
        }
        for (member, connections) in model.iter().enumerate() {
            prop_assert_eq!(presences.status(member as u64), status(connections));
        }
        let expected: Vec<MemberPresence> = (0..3)
            .filter(|&member| !model[member].is_empty())
            .map(|member| MemberPresence { member_id: member as u64, status: status(&model[member]) })
            .collect();
        prop_assert_eq!(presences.snapshot(), expected);
        prop_assert_eq!(presences.connections(), model.iter().map(Vec::len).sum::<usize>());
    }
}

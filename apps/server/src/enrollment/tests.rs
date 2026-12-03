//! Device invitations and recovery links against joining §5 and ADR 0034.

use partycast_protocol::Role;
use proptest::prelude::*;

use super::*;
use crate::{db, members};

const NOW: i64 = 1_000;

proptest! {
    /// Joining §5: a lifetime is 60 seconds up to the kind's longest; absent,
    /// the default.
    #[test]
    fn lifetimes_stay_within_their_bounds(asked in proptest::option::of(0..2 * DEVICE_LIFETIME)) {
        let lifetime = lifetime(asked, RECOVERY_LIFETIME, RECOVERY_MAX_LIFETIME);
        match asked {
            None => prop_assert_eq!(lifetime, Some(RECOVERY_LIFETIME)),
            Some(seconds) => prop_assert_eq!(
                lifetime.is_some(),
                (MIN_LIFETIME..=RECOVERY_MAX_LIFETIME).contains(&seconds)
            ),
        }
    }
}

fn member(connection: &Connection) -> u64 {
    members::create(connection, "Ana", Role::Member, "ed25519:a", 1)
        .unwrap()
        .id
}

fn code(member_id: u64, kind: Kind) -> NewCode {
    NewCode {
        member_id,
        kind,
        created_by: Some(member_id),
        created_by_key: Some(1),
        expires_at: NOW + 100,
        sign_out_devices: kind == Kind::Recovery,
    }
}

#[test]
fn a_code_is_found_in_any_case_until_it_is_used() {
    let connection = db::in_memory();
    let ana = member(&connection);
    let (id, secret) = create(&connection, &code(ana, Kind::Device), NOW).unwrap();
    let upper = secret.as_str().to_ascii_uppercase();
    let found = find(&connection, &upper, NOW).unwrap().unwrap();
    assert_eq!(
        (found.id, found.member_id, found.kind),
        (id, ana, Kind::Device)
    );
    assert_eq!(found.created_by_key, Some(1));
    spend(&connection, id, 2, NOW).unwrap();
    assert_eq!(find(&connection, secret.as_str(), NOW).unwrap(), None);
}

#[test]
fn expired_revoked_unknown_and_malformed_codes_are_not_found() {
    let connection = db::in_memory();
    let ana = member(&connection);
    let (_, expired) = create(&connection, &code(ana, Kind::Device), NOW).unwrap();
    assert_eq!(
        find(&connection, expired.as_str(), NOW + 100).unwrap(),
        None
    );
    let (id, revoked) = create(&connection, &code(ana, Kind::Device), NOW).unwrap();
    assert!(revoke(&connection, id, NOW).unwrap());
    assert!(!revoke(&connection, id, NOW).unwrap(), "once only");
    assert_eq!(find(&connection, revoked.as_str(), NOW).unwrap(), None);
    let unknown = EnrollmentCode::from_bytes(&[7; 16]);
    for text in [unknown.as_str(), "not a code", ""] {
        assert_eq!(find(&connection, text, NOW).unwrap(), None, "{text}");
    }
}

#[test]
fn a_new_recovery_link_revokes_the_earlier_one_and_both_are_audited() {
    let connection = db::in_memory();
    let ana = member(&connection);
    let (first, _) = issue_recovery(&connection, &code(ana, Kind::Recovery), NOW).unwrap();
    let (second, _) = issue_recovery(&connection, &code(ana, Kind::Recovery), NOW).unwrap();
    let listed: Vec<_> = (list_recovery(&connection, NOW).unwrap().into_iter())
        .map(|link| (link.id, link.member_id, link.sign_out_devices))
        .collect();
    assert_eq!(listed, [(second, ana, true)]);
    assert_eq!(recovery_member(&connection, first, NOW).unwrap(), None);
    assert_eq!(
        recovery_member(&connection, second, NOW).unwrap(),
        Some(ana)
    );
    let entries = audit::list(&connection, None, 10).unwrap();
    let actions: Vec<_> = entries.iter().map(|entry| entry.action).collect();
    assert_eq!(
        actions,
        [
            AuditAction::RecoveryLinkCreated,
            AuditAction::RecoveryLinkRevoked,
            AuditAction::RecoveryLinkCreated,
        ]
    );
    assert_eq!(
        entries[1].detail.as_deref(),
        Some(first.to_string().as_str())
    );
}

#[test]
fn a_revoked_key_takes_its_unused_device_invitations_with_it() {
    let connection = db::in_memory();
    let ana = member(&connection);
    let (_, secret) = create(&connection, &code(ana, Kind::Device), NOW).unwrap();
    revoke_made_by_key(&connection, 1, NOW).unwrap();
    assert_eq!(find(&connection, secret.as_str(), NOW).unwrap(), None);
}

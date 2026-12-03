use partycast_protocol::{Channel, ChannelKind, Member, Message, ServerFrame, ServerProfile};

use super::*;

const WELCOME: u64 = 1;
const OTHER: u64 = 2;

fn event(frame: ServerFrame) -> Event {
    Event {
        seq: 1,
        audience: None,
        frame,
        key: None,
        closes: None,
        approvers: Vec::new(),
    }
}

fn message(channel_id: u64) -> ServerFrame {
    let message = Message {
        id: 9,
        channel_id,
        author_id: Some(3),
        content: "hi".into(),
        reply_to: None,
        mentions: Vec::new(),
        reactions: Vec::new(),
        attachments: Vec::new(),
        silent: false,
        created_at: 1,
        edited_at: None,
    };
    ServerFrame::MessageCreated { seq: 1, message }
}

fn channel(id: u64) -> ServerFrame {
    let channel = Channel {
        id,
        name: "x".into(),
        kind: ChannelKind::Text,
        position: 0,
        last_message_id: None,
    };
    ServerFrame::ChannelCreated { seq: 1, channel }
}

fn member(id: u64, role: Role) -> ServerFrame {
    let member = Member {
        id,
        nickname: "Ana".into(),
        role,
        joined_at: 1,
        avatar: None,
    };
    ServerFrame::MemberUpdated { seq: 1, member }
}

const fn typing(channel_id: u64) -> ServerFrame {
    ServerFrame::Typing {
        seq: 1,
        channel_id,
        member_id: 3,
    }
}

const fn deleted(channel_id: u64) -> ServerFrame {
    ServerFrame::ChannelDeleted { seq: 1, channel_id }
}

const fn left_voice(channel_id: u64) -> ServerFrame {
    ServerFrame::VoiceLeft {
        seq: 1,
        member_id: 3,
        channel_id,
    }
}

/// What a new member sees of each frame, the welcome channel being 1.
fn seen_by_new_members() -> Vec<(ServerFrame, bool)> {
    let removed = ServerFrame::MemberRemoved {
        seq: 1,
        member_id: 3,
    };
    vec![
        (message(WELCOME), true),
        (message(OTHER), false),
        (channel(WELCOME), true),
        (channel(OTHER), false),
        (typing(WELCOME), true),
        (typing(OTHER), false),
        (deleted(OTHER), false),
        (left_voice(OTHER), false),
        (member(3, Role::Member), true),
        (removed, true),
    ]
}

#[test]
fn a_new_member_hears_only_of_the_welcome_channel_and_never_of_voice() {
    let access = Access::new((7, 70), Role::NewMember, Some(WELCOME));
    for (frame, seen) in seen_by_new_members() {
        assert_eq!(access.sees(&event(frame.clone())), seen, "{frame:?}");
    }
    assert!(Access::new((7, 70), Role::Member, Some(WELCOME)).sees(&event(message(OTHER))));
    assert!(!Access::new((7, 70), Role::NewMember, None).sees(&event(message(WELCOME))));
}

#[test]
fn approval_demotion_and_a_new_welcome_channel_close_the_connection() {
    let new_member = Access::new((7, 70), Role::NewMember, Some(WELCOME));
    let member_access = Access::new((7, 70), Role::Member, Some(WELCOME));
    let changed = Some(close::ACCESS_CHANGED);
    assert_eq!(new_member.closing(&event(member(7, Role::Member))), changed);
    assert_eq!(
        member_access.closing(&event(member(7, Role::NewMember))),
        changed
    );
    assert_eq!(
        member_access.closing(&event(member(7, Role::Moderator))),
        None
    );
    assert_eq!(new_member.closing(&event(member(3, Role::Member))), None);
    let moved = ServerProfile {
        icon: None,
        welcome_channel_id: Some(OTHER),
        attachments: None,
    };
    let server = |server| event(ServerFrame::ServerUpdated { seq: 1, server });
    assert_eq!(new_member.closing(&server(moved.clone())), changed);
    assert_eq!(member_access.closing(&server(moved)), None);
    let icon_only = ServerProfile {
        icon: Some("a".repeat(64)),
        welcome_channel_id: Some(WELCOME),
        attachments: None,
    };
    assert_eq!(new_member.closing(&server(icon_only)), None);
}

fn device(id: u64) -> partycast_protocol::Device {
    partycast_protocol::Device {
        id,
        label: None,
        enrolled_via: partycast_protocol::EnrolledVia::Join,
        added_at: 1,
        added_by: None,
        last_seen_at: None,
        current: false,
    }
}

/// Chat §11, realtime §3: each connection sees its own key as `current`,
/// and only the revoked key's connections close, with `DEVICE_REVOKED`.
#[test]
fn a_device_list_marks_each_connections_key_and_closes_only_the_revoked_one() {
    let listed = Event {
        seq: 4,
        audience: Some(7),
        frame: ServerFrame::DevicesUpdated {
            seq: 4,
            devices: vec![device(70), device(71)],
        },
        key: None,
        closes: Some(super::super::hub::Closes::Key(72, close::DEVICE_REVOKED)),
        approvers: Vec::new(),
    };
    let on_70 = Access::new((7, 70), Role::Member, None);
    let on_72 = Access::new((7, 72), Role::Member, None);
    let ServerFrame::DevicesUpdated { devices, .. } = on_70.tailor(&listed).into_owned() else {
        panic!("still a device list");
    };
    let current: Vec<_> = devices.iter().map(|device| device.current).collect();
    assert_eq!(current, [true, false]);
    assert_eq!(on_70.closing(&listed), None);
    assert_eq!(on_72.closing(&listed), Some(close::DEVICE_REVOKED));
    assert!(!Access::new((8, 72), Role::Member, None).sees(&listed));
    let other = event(message(WELCOME));
    assert!(matches!(
        on_70.tailor(&other),
        std::borrow::Cow::Borrowed(_)
    ));
}

/// Chat §14: each connection learns whether its own key may approve the
/// member's pending recovery change.
#[test]
fn a_recovery_phrase_says_whether_each_connections_key_may_approve() {
    let recovery = partycast_protocol::Recovery {
        set: false,
        created_at: None,
        created_by: None,
        pending: Some(partycast_protocol::PendingRecovery {
            action: partycast_protocol::RecoveryAction::Set,
            effective_at: 10,
            requested_by: 70,
            approvable: false,
        }),
    };
    let updated = Event {
        audience: Some(7),
        approvers: vec![71],
        ..event(ServerFrame::RecoveryUpdated { seq: 1, recovery })
    };
    let approvable = |key_id| {
        let access = Access::new((7, key_id), Role::Member, None);
        let ServerFrame::RecoveryUpdated { recovery, .. } = access.tailor(&updated).into_owned()
        else {
            panic!("still a recovery phrase");
        };
        recovery.pending.unwrap().approvable
    };
    assert_eq!((approvable(70), approvable(71)), (false, true));
}

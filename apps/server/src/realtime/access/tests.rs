use partycast_protocol::{Channel, ChannelKind, Member, Message, ServerFrame, ServerProfile};

use super::*;

const WELCOME: u64 = 1;
const OTHER: u64 = 2;

fn event(frame: ServerFrame) -> Event {
    Event {
        seq: 1,
        audience: None,
        frame,
        closes: None,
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
    let access = Access::new(7, Role::NewMember, Some(WELCOME));
    for (frame, seen) in seen_by_new_members() {
        assert_eq!(access.sees(&event(frame.clone())), seen, "{frame:?}");
    }
    assert!(Access::new(7, Role::Member, Some(WELCOME)).sees(&event(message(OTHER))));
    assert!(!Access::new(7, Role::NewMember, None).sees(&event(message(WELCOME))));
}

#[test]
fn approval_demotion_and_a_new_welcome_channel_close_the_connection() {
    let new_member = Access::new(7, Role::NewMember, Some(WELCOME));
    let member_access = Access::new(7, Role::Member, Some(WELCOME));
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

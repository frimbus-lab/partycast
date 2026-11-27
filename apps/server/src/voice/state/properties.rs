//! Voice state against `docs/spec/voice.md` §3 and §5: whatever LiveKit and
//! clients report, in any order, a client that applies the announced changes
//! sees exactly the server's state, and no room shows more than four shares.

use std::collections::BTreeMap;
use std::time::Duration;

use proptest::prelude::*;

use super::*;

#[derive(Debug, Clone)]
enum Step {
    Join(u64, Session),
    Leave(u64, u64, String),
    Track(u64, u64, String, String, Source, bool),
    Report(u64, Switches),
    Close(u64),
    /// A listing, taken before (`true`) or after the latest webhook.
    Reconcile(Vec<(u64, Session)>, bool),
}

fn sid() -> impl Strategy<Value = String> {
    (0..4_u8).prop_map(|n| format!("PA_{n}"))
}

fn session() -> impl Strategy<Value = Session> {
    let tracks = || prop::collection::btree_set((0..6_u8).prop_map(|n| format!("TR_{n}")), 0..3);
    (1..3_u64, sid(), 0..5_u64, tracks(), tracks()).prop_map(
        |(channel_id, sid, joined_at, cameras, screens)| Session {
            channel_id,
            sid,
            joined_at,
            cameras,
            screens,
        },
    )
}

fn track_step() -> impl Strategy<Value = Step> {
    let source = prop_oneof![Just(Source::Camera), Just(Source::Screen)];
    let track = (0..6_u8).prop_map(|n| format!("TR_{n}"));
    (1..7_u64, 1..3_u64, sid(), track, source, any::<bool>()).prop_map(
        |(member, channel, sid, track, source, published)| {
            Step::Track(member, channel, sid, track, source, published)
        },
    )
}

fn step() -> impl Strategy<Value = Step> {
    let member = || 1..7_u64;
    prop_oneof![
        (member(), session()).prop_map(|(member, session)| Step::Join(member, session)),
        (member(), 1..3_u64, sid())
            .prop_map(|(member, channel, sid)| Step::Leave(member, channel, sid)),
        track_step(),
        (member(), any::<(bool, bool)>()).prop_map(|(member, (self_mute, self_deaf))| {
            Step::Report(
                member,
                Switches {
                    self_mute,
                    self_deaf,
                },
            )
        }),
        (1..3_u64).prop_map(Step::Close),
        (
            prop::collection::vec((member(), session()), 0..6),
            any::<bool>()
        )
            .prop_map(|(listed, stale)| Step::Reconcile(listed, stale)),
    ]
}

/// Applies `step` at `now`, with `before` an instant older than every step.
fn apply(states: &mut VoiceStates, step: Step, now: Instant, before: Instant) -> Update {
    match step {
        Step::Join(member, session) => states.join(member, session, now),
        Step::Leave(member, channel, sid) => states.leave(member, channel, &sid, now),
        Step::Track(member, channel_id, sid, track_sid, source, published) => {
            let track = Track {
                channel_id,
                sid: &sid,
                track_sid: &track_sid,
                source,
                published,
            };
            states.track(member, track, now)
        }
        Step::Report(member, switches) => states.report(member, switches),
        Step::Close(channel) => states.close(channel, now),
        Step::Reconcile(listed, stale) => {
            states.reconcile(listed, if stale { before } else { now })
        }
    }
}

/// What a client holds after applying the announced changes.
fn replay(client: &mut BTreeMap<u64, VoiceState>, changes: Vec<Change>) {
    for change in changes {
        match change {
            Change::Joined(state) | Change::Updated(state) => {
                client.insert(state.member_id, state);
            }
            Change::Left { member_id, .. } => {
                client.remove(&member_id);
            }
        }
    }
}

proptest! {
    #[test]
    fn announced_changes_reproduce_the_state(steps in prop::collection::vec(step(), 0..40)) {
        let mut states = VoiceStates::default();
        let mut client = BTreeMap::new();
        let start = Instant::now();
        for (n, step) in steps.into_iter().enumerate() {
            let now = start + Duration::from_millis(10 * (n as u64 + 1));
            let update = apply(&mut states, step, now, start);
            replay(&mut client, update.changes);
            let snapshot: Vec<VoiceState> = client.values().cloned().collect();
            prop_assert_eq!(&snapshot, &states.snapshot());
            for channel in 1..3 {
                let shares = snapshot.iter().filter(|s| s.channel_id == channel && s.screen).count();
                prop_assert!(shares <= MAX_SCREEN_SHARES, "{} shares in {}", shares, channel);
            }
        }
    }

    #[test]
    fn listing_the_current_state_changes_nothing(steps in prop::collection::vec(step(), 0..30)) {
        let mut states = VoiceStates::default();
        let start = Instant::now();
        for (n, step) in steps.into_iter().enumerate() {
            let now = start + Duration::from_millis(10 * (n as u64 + 1));
            apply(&mut states, step, now, start);
        }
        let listed = states.entries.iter()
            .map(|(&member, entry)| (member, entry.session.clone()))
            .collect();
        let later = start + Duration::from_secs(60);
        prop_assert_eq!(states.reconcile(listed, later), Update::default());
    }

    #[test]
    fn a_stale_participant_changes_nothing(
        steps in prop::collection::vec(step(), 0..30),
        member in 1..7_u64,
        channel in 1..3_u64,
    ) {
        let mut states = VoiceStates::default();
        let start = Instant::now();
        for (n, step) in steps.into_iter().enumerate() {
            let now = start + Duration::from_millis(10 * (n as u64 + 1));
            apply(&mut states, step, now, start);
        }
        let before = states.snapshot();
        let now = start + Duration::from_secs(60);
        prop_assert_eq!(states.leave(member, channel, "PA_gone", now), Update::default());
        let track = Track { channel_id: channel, sid: "PA_gone", track_sid: "TR_0", source: Source::Screen, published: true };
        prop_assert_eq!(states.track(member, track, now), Update::default());
        prop_assert_eq!(states.snapshot(), before);
    }
}

//! Brings voice state and grants in line with what LiveKit lists, at
//! start-up and periodically, so missed webhooks, failed calls and server
//! restarts heal (`docs/spec/voice.md` §4).

use std::time::Duration;

use partycast_protocol::Role;
use rusqlite::Connection;
use tokio::time::{Instant, MissedTickBehavior};

use super::grants::{Granted, granted, wanted};
use super::state::{Action, Session};
use super::{Voice, decimal_id, may_join, session};
use crate::api::ApiError;
use crate::http::AppState;
use crate::livekit::models::Participant;
use crate::media::MediaFeatures;
use crate::realtime::Hub;

/// How often voice state is compared with LiveKit's rooms.
pub const RECONCILE_INTERVAL: Duration = Duration::from_secs(30);

/// Reconciles now and then every [`RECONCILE_INTERVAL`], forever. Abort the
/// task to stop it.
pub async fn run_reconciler(state: AppState) {
    let mut interval = tokio::time::interval(RECONCILE_INTERVAL);
    interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        interval.tick().await;
        if let Err(error) = reconcile(&state).await {
            tracing::warn!(error = format!("{error:#}"), "cannot list LiveKit's rooms");
        }
        if let Err(error) = crate::watch::reconcile(&state).await {
            tracing::warn!(
                error = format!("{error:#}"),
                "cannot list LiveKit's watch rooms"
            );
        }
    }
}

/// A member's participant as LiveKit lists it.
#[derive(Debug)]
struct Listed {
    member_id: u64,
    session: Session,
    /// What LiveKit lets it publish, if it said.
    granted: Option<Granted>,
}

/// Lists this server's rooms and their participants, and corrects voice
/// state to match. Participants who may not be there are removed, and
/// grants that differ from what the server wants are sent again.
///
/// # Errors
/// Fails when LiveKit cannot be listed or the database fails.
pub async fn reconcile(state: &AppState) -> anyhow::Result<()> {
    let Some(voice) = state.voice.clone() else {
        return Ok(());
    };
    let since = Instant::now();
    let listed = list(&voice).await?;
    let features = state.features;
    let actions = state
        .write(move |connection, hub| correct(connection, hub, listed, (since, features)))
        .await
        .map_err(|error| anyhow::anyhow!("the database failed: {error:?}"))?;
    voice.perform(actions);
    Ok(())
}

/// Corrects voice state to `listed`, a listing that began at `since`, and
/// returns what LiveKit is to be asked to do.
fn correct(
    connection: &mut Connection,
    hub: &Hub,
    listed: Vec<Listed>,
    (since, features): (Instant, MediaFeatures),
) -> Result<Vec<Action>, ApiError> {
    let (admitted, grants, mut actions) = admit(connection, listed)?;
    actions.extend(hub.voice(|voice| voice.reconcile(admitted, since)));
    actions.extend(
        grants
            .into_iter()
            .filter_map(|grant| grant.resend(hub, features)),
    );
    Ok(actions)
}

/// Sessions of members who may be there, their grants, and removals.
type Admission = (Vec<(u64, Session)>, Vec<Grant>, Vec<Action>);

/// Splits a listing into the sessions of members who may be there, their
/// grants, and the removal of everyone else.
fn admit(connection: &Connection, listed: Vec<Listed>) -> rusqlite::Result<Admission> {
    let (mut admitted, mut grants, mut removals) = (Vec::new(), Vec::new(), Vec::new());
    for Listed {
        member_id,
        session,
        granted,
    } in listed
    {
        let channel_id = session.channel_id;
        match may_join(connection, member_id, channel_id)? {
            Some(role) => {
                let grant = Grant {
                    member_id,
                    channel_id,
                    role,
                    granted,
                };
                grants.push(grant);
                admitted.push((member_id, session));
            }
            None => removals.push(Action::Remove {
                channel_id,
                member_id,
            }),
        }
    }
    Ok((admitted, grants, removals))
}

/// A member's grant as LiveKit listed it.
struct Grant {
    member_id: u64,
    channel_id: u64,
    role: Role,
    granted: Option<Granted>,
}

impl Grant {
    /// The action that sends the member's grant again, if LiveKit's differs
    /// from what the server wants for them now.
    fn resend(self, hub: &Hub, features: MediaFeatures) -> Option<Action> {
        let (channel_id, screen) = hub
            .with_voice(|voice| voice.screen_allowed(self.member_id))
            .filter(|(channel_id, _)| *channel_id == self.channel_id)?;
        (self.granted? != wanted(self.role, features, screen)).then_some(Action::AllowScreen {
            channel_id,
            member_id: self.member_id,
            allowed: screen,
        })
    }
}

/// Every member's active participant in this server's rooms. Participants
/// that are not members are removed on the way.
async fn list(voice: &Voice) -> anyhow::Result<Vec<Listed>> {
    let mut listed = Vec::new();
    for room in voice.rooms.list_rooms().await? {
        let Some(channel_id) = voice.names.channel(&room) else {
            continue;
        };
        for participant in voice.rooms.list_participants(&room).await? {
            if let Some(entry) = listing(voice, channel_id, &participant) {
                listed.push(entry);
            }
        }
    }
    Ok(listed)
}

fn listing(voice: &Voice, channel_id: u64, participant: &Participant) -> Option<Listed> {
    let Some(member_id) = decimal_id(&participant.identity) else {
        voice.remove_stranger(channel_id, &participant.identity);
        return None;
    };
    participant.is_active().then(|| Listed {
        member_id,
        session: session(channel_id, participant),
        granted: granted(participant.permission.as_ref()),
    })
}

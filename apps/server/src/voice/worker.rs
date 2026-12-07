//! What the server asks LiveKit to do, one job at a time and in order, so a
//! member's grant changes never overtake each other. Grants are sent as
//! wanted at the moment the job runs, not as wanted when it was queued, and
//! reconciliation queues them again whenever LiveKit's differ, so a failed
//! call is retried and a stale one is corrected.

use std::sync::Arc;

use partycast_protocol::{MediaSource, Role};
use tokio::sync::mpsc;

use super::RoomNames;
use super::grants::{sends_data, wanted_sources};
use super::state::Action;
use crate::db::Database;
use crate::livekit::rooms::RoomService;
use crate::media::MediaFeatures;
use crate::members;
use crate::realtime::Hub;

/// Jobs that may wait. Past this, new ones are dropped and logged; the next
/// reconciliation queues what still applies.
pub const QUEUE: usize = 1024;

#[derive(Debug)]
pub enum Job {
    Act(Action),
    /// Disconnect a participant that is not a member.
    RemoveStranger {
        channel_id: u64,
        identity: String,
    },
    /// End a deleted channel's room.
    Close(u64),
    /// Disconnect a participant from a room that is not a voice channel's:
    /// a watch room (voice.md §8).
    RemoveFrom {
        room: String,
        identity: String,
    },
    /// End a room that is not a voice channel's.
    DeleteRoom(String),
}

#[derive(Debug)]
pub struct Worker {
    pub rooms: RoomService,
    pub names: RoomNames,
    pub features: MediaFeatures,
    pub db: Database,
    pub hub: Arc<Hub>,
}

impl Worker {
    /// Runs jobs until every sender is gone.
    pub async fn run(self, mut jobs: mpsc::Receiver<Job>) {
        while let Some(job) = jobs.recv().await {
            if let Err(error) = self.run_job(&job).await {
                tracing::warn!(error = format!("{error:#}"), ?job, "LiveKit refused");
            }
        }
    }

    async fn run_job(&self, job: &Job) -> anyhow::Result<()> {
        match *job {
            Job::Act(Action::Remove {
                channel_id,
                member_id,
            }) => self.remove(channel_id, &member_id.to_string()).await,
            Job::RemoveStranger {
                channel_id,
                ref identity,
            } => self.remove(channel_id, identity).await,
            Job::Act(Action::AllowScreen { member_id, .. }) => self.grant(member_id).await,
            Job::Close(channel_id) => {
                let room = self.names.room(channel_id);
                self.rooms.delete_room(&room).await
            }
            Job::RemoveFrom {
                ref room,
                ref identity,
            } => self.rooms.remove_participant(room, identity).await,
            Job::DeleteRoom(ref room) => self.rooms.delete_room(room).await,
        }
    }

    async fn remove(&self, channel_id: u64, identity: &str) -> anyhow::Result<()> {
        let room = self.names.room(channel_id);
        self.rooms.remove_participant(&room, identity).await
    }

    /// Sends the member's grant as it stands now: their role's sources on
    /// this server, without screen sharing while they are over the cap.
    /// Nothing is sent for a member no longer in voice.
    async fn grant(&self, member_id: u64) -> anyhow::Result<()> {
        let Some((channel_id, screen)) =
            self.hub.with_voice(|voice| voice.screen_allowed(member_id))
        else {
            return Ok(());
        };
        let (granted, data) = self.granted(member_id, screen).await?;
        let room = self.names.room(channel_id);
        let identity = member_id.to_string();
        self.rooms
            .set_sources(&room, &identity, &granted, data)
            .await
    }

    /// The sources the member's grant holds, with screen sharing only if
    /// `screen`, and whether it allows data.
    async fn granted(
        &self,
        member_id: u64,
        screen: bool,
    ) -> anyhow::Result<(Vec<MediaSource>, bool)> {
        let member = self
            .db
            .call(move |connection| Ok::<_, anyhow::Error>(members::get(connection, member_id)?))
            .await?;
        let role = member.map_or(Role::Member, |member| member.role);
        Ok((
            wanted_sources(role, self.features, screen),
            sends_data(role),
        ))
    }
}

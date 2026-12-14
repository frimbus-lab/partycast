//! What the server asks LiveKit to do, one job at a time and in order, so a
//! member's grant changes never overtake each other. Grants are sent as
//! wanted at the moment the job runs, not as wanted when it was queued, and
//! reconciliation queues them again whenever LiveKit's differ, so a failed
//! call is retried and a stale one is corrected.
//!
//! Ending a watch room is the exception (voice.md §8): guests keep watching
//! until it is gone, so a deletion that fails is queued again, a few times,
//! a little later each time, before the reconciliation is left to do it.

use std::sync::Arc;
use std::time::Duration;

use partycast_protocol::{MediaSource, Role};
use tokio::sync::mpsc::{self, WeakSender};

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

/// How long a watch room's deletion that failed, or found the queue full,
/// waits before each new attempt: four more, the last 15 seconds after the
/// first, within the 30 seconds of a reconciliation.
pub const DELETE_RETRIES: [Duration; 4] = [
    Duration::from_secs(1),
    Duration::from_secs(2),
    Duration::from_secs(4),
    Duration::from_secs(8),
];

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
    /// End a room that is not a voice channel's: a watch room. `attempt`
    /// counts the attempts before this one.
    DeleteRoom {
        room: String,
        attempt: usize,
    },
    /// Create a watch room that lets at most `limit` participants in.
    CreateRoom {
        room: String,
        limit: u32,
    },
    /// Set a watch room's metadata: how many guests watch.
    RoomMetadata {
        room: String,
        metadata: String,
    },
}

#[derive(Debug)]
pub struct Worker {
    pub rooms: RoomService,
    pub names: RoomNames,
    pub features: MediaFeatures,
    pub db: Database,
    pub hub: Arc<Hub>,
    /// Queues a failed deletion again; it does not keep the queue open.
    pub retry: WeakSender<Job>,
}

impl Worker {
    /// Runs jobs until every sender is gone.
    pub async fn run(self, mut jobs: mpsc::Receiver<Job>) {
        while let Some(job) = jobs.recv().await {
            if let Err(error) = self.run_job(&job).await {
                tracing::warn!(error = format!("{error:#}"), ?job, "LiveKit refused");
                if let Job::DeleteRoom { room, attempt } = job {
                    retry_deletion(self.retry.clone(), room, attempt);
                }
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
            Job::DeleteRoom { ref room, .. } => self.rooms.delete_room(room).await,
            Job::CreateRoom { ref room, limit } => self.rooms.create_room(room, limit).await,
            Job::RoomMetadata {
                ref room,
                ref metadata,
            } => self.rooms.set_room_metadata(room, metadata).await,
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

/// Queues the deletion of `room`, after `attempt` attempts; with the queue
/// full, that counts as one more failed attempt.
pub fn queue_deletion(jobs: &mpsc::Sender<Job>, room: String, attempt: usize) {
    if let Err(error) = jobs.try_send(Job::DeleteRoom { room, attempt }) {
        tracing::warn!(%error, "LiveKit work is backed up; a watch room waits");
        if let Job::DeleteRoom { room, attempt } = error.into_inner() {
            retry_deletion(jobs.downgrade(), room, attempt);
        }
    }
}

/// Queues the deletion of `room` again after the delay for its `attempt`, off
/// the worker, so other jobs do not wait for it. Past the last attempt, the
/// reconciliation deletes the room.
fn retry_deletion(jobs: WeakSender<Job>, room: String, attempt: usize) {
    let Some(&delay) = DELETE_RETRIES.get(attempt) else {
        tracing::warn!(
            room,
            "LiveKit did not end a watch room; reconciliation will"
        );
        return;
    };
    tokio::spawn(async move {
        tokio::time::sleep(delay).await;
        if let Some(sender) = jobs.upgrade() {
            queue_deletion(&sender, room, attempt + 1);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The rooms queued, in order, with their attempts.
    fn queued(jobs: &mut mpsc::Receiver<Job>) -> Vec<(String, usize)> {
        let mut found = Vec::new();
        while let Ok(job) = jobs.try_recv() {
            if let Job::DeleteRoom { room, attempt } = job {
                found.push((room, attempt));
            }
        }
        found
    }

    #[tokio::test(start_paused = true)]
    async fn a_deletion_is_queued_again_after_its_delay_and_a_full_queue_waits_longer() {
        let (sender, mut jobs) = mpsc::channel(1);
        retry_deletion(sender.downgrade(), "w".into(), 0);
        tokio::time::sleep(DELETE_RETRIES[0]).await;
        tokio::task::yield_now().await;
        assert_eq!(queued(&mut jobs), [("w".to_owned(), 1)]);
        // The queue is full when the next attempt is due: it waits for the one after.
        sender.try_send(Job::Close(1)).unwrap();
        retry_deletion(sender.downgrade(), "w".into(), 1);
        tokio::time::sleep(DELETE_RETRIES[1]).await;
        tokio::task::yield_now().await;
        assert_eq!(queued(&mut jobs), []);
        tokio::time::sleep(DELETE_RETRIES[2]).await;
        tokio::task::yield_now().await;
        assert_eq!(queued(&mut jobs), [("w".to_owned(), 3)]);
    }

    #[tokio::test(start_paused = true)]
    async fn the_last_attempt_is_not_repeated() {
        let (sender, mut jobs) = mpsc::channel(1);
        retry_deletion(sender.downgrade(), "w".into(), DELETE_RETRIES.len());
        tokio::time::sleep(DELETE_RETRIES.iter().sum()).await;
        tokio::task::yield_now().await;
        assert_eq!(queued(&mut jobs), []);
    }
}

//! Subscribing to other members' video, at most a number of streams at a time,
//! and counting the frames that arrive decoded.

use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use livekit::prelude::{
    RemoteTrack, RemoteTrackPublication, RemoteVideoTrack, Room, RoomEvent, TrackKind, TrackSid,
};
use livekit::webrtc::prelude::VideoBuffer;
use livekit::webrtc::video_stream::native::NativeVideoStream;
use tokio::task::JoinHandle;
use tokio_stream::StreamExt;

use crate::MediaError;
use crate::read_stats;
use crate::stats::InboundVideo;

/// One subscribed video stream. Frames are decoded, counted and dropped.
#[derive(Debug)]
pub struct WatchedVideo {
    /// The identity of the member who publishes it.
    pub participant: String,
    track: RemoteVideoTrack,
    frames: Arc<AtomicU64>,
    /// The last frame's width in the high 32 bits and height in the low.
    size: Arc<AtomicU64>,
    reader: JoinHandle<()>,
}

/// The video streams of a room this member watches: up to `max`, the first
/// ones published.
#[derive(Debug)]
pub struct VideoWatch {
    max: usize,
    requested: HashSet<TrackSid>,
    watched: BTreeMap<String, WatchedVideo>,
}

impl WatchedVideo {
    fn start(track: RemoteVideoTrack, participant: String) -> Self {
        let mut stream = NativeVideoStream::new(track.rtc_track());
        let frames = Arc::new(AtomicU64::new(0));
        let size = Arc::new(AtomicU64::new(0));
        let (counted, sized) = (Arc::clone(&frames), Arc::clone(&size));
        let reader = tokio::spawn(async move {
            while let Some(frame) = stream.next().await {
                let packed =
                    (u64::from(frame.buffer.width()) << 32) | u64::from(frame.buffer.height());
                sized.store(packed, Ordering::Relaxed);
                counted.fetch_add(1, Ordering::Relaxed);
            }
        });
        Self {
            participant,
            track,
            frames,
            size,
            reader,
        }
    }

    /// How many decoded frames have reached this member so far.
    pub fn frames_delivered(&self) -> u64 {
        self.frames.load(Ordering::Relaxed)
    }

    /// The width and height of the last decoded frame.
    pub fn last_size(&self) -> (u32, u32) {
        let packed = self.size.load(Ordering::Relaxed);
        let width = u32::try_from(packed >> 32).unwrap_or(0);
        let height = u32::try_from(packed & u64::from(u32::MAX)).unwrap_or(0);
        (width, height)
    }

    /// Reads the receiver's statistics of the stream.
    ///
    /// # Errors
    /// [`MediaError::Room`] when the stream has no receiver any more.
    pub async fn stats(&self) -> Result<Option<InboundVideo>, MediaError> {
        Ok(read_stats::inbound_video(&self.track.get_stats().await?))
    }
}

impl Drop for WatchedVideo {
    fn drop(&mut self) {
        self.reader.abort();
    }
}

impl VideoWatch {
    /// Watches up to `max` video streams.
    pub fn new(max: usize) -> Self {
        Self {
            max,
            requested: HashSet::new(),
            watched: BTreeMap::new(),
        }
    }

    /// Subscribes to the video already published in `room`, up to the limit.
    pub fn request_published(&mut self, room: &Room) {
        for participant in room.remote_participants().into_values() {
            for publication in participant.track_publications().into_values() {
                self.request(&publication);
            }
        }
    }

    /// Follows the room: subscribes to new video while under the limit, counts
    /// frames of subscribed video, and frees a place when a stream ends.
    pub fn on_event(&mut self, event: RoomEvent) {
        match event {
            RoomEvent::TrackPublished { publication, .. } => self.request(&publication),
            RoomEvent::TrackSubscribed {
                track: RemoteTrack::Video(track),
                participant,
                ..
            } => {
                let identity = participant.identity().to_string();
                self.watched.insert(
                    track.sid().to_string(),
                    WatchedVideo::start(track, identity),
                );
            }
            RoomEvent::TrackUnsubscribed { publication, .. }
            | RoomEvent::TrackUnpublished { publication, .. } => {
                self.requested.remove(&publication.sid());
                self.watched.remove(publication.sid().as_str());
            }
            _ => {}
        }
    }

    /// The streams subscribed now, by track id.
    pub fn watched(&self) -> &BTreeMap<String, WatchedVideo> {
        &self.watched
    }

    fn request(&mut self, publication: &RemoteTrackPublication) {
        if publication.kind() == TrackKind::Video
            && self.requested.len() < self.max
            && self.requested.insert(publication.sid())
        {
            publication.set_subscribed(true);
        }
    }
}

//! `watch`: subscribes to the room's video, up to `--max` streams, decodes each
//! frame and drops it, and measures decoding. No window is opened, so this is
//! the cost of receiving and decoding alone.

use std::collections::BTreeMap;

use livekit::prelude::RoomEvent;
use partycast_client_media::session::Subscriptions;
use partycast_client_media::subscribe::VideoWatch;
use tokio::sync::mpsc::UnboundedReceiver;

use crate::cli::WatchArgs;
use crate::join::join;
use crate::meters::VideoMeter;
use crate::record::Sample;
use crate::system::{Sampler, Scope};
use crate::ticker::Ticker;
use crate::{Outcome, ProbeError, run::Run};

/// What the watched streams' samples are read with.
struct Meters {
    videos: BTreeMap<String, VideoMeter>,
    sampler: Sampler,
    /// The most frames any stream has decoded so far.
    decoded: u64,
}

/// Runs `watch`.
///
/// # Errors
/// When the room cannot be joined.
pub async fn run(args: WatchArgs) -> Result<Outcome, ProbeError> {
    let sampler =
        Sampler::new(Scope::Own).map_err(|error| ProbeError::System(error.to_string()))?;
    let (room, events) = join(
        &args.connection,
        "watch",
        args.seconds,
        Subscriptions::OnRequest,
    )
    .await?;
    let mut watch = VideoWatch::new(usize::from(args.max));
    watch.request_published(&room);
    let mut run = Run::start("watch", args.seconds, &args);
    let mut meters = Meters {
        videos: BTreeMap::new(),
        sampler,
        decoded: 0,
    };
    record(&mut run, &mut watch, &mut meters, events, args.seconds).await;
    drop(watch);
    if let Err(error) = room.close().await {
        run.note(format!("leaving the room: {error}"));
    }
    if meters.videos.is_empty() {
        run.note("no video was published in the room during the run".into());
    }
    let failure = (args.require_frames && meters.decoded == 0).then_some(ProbeError::NoFrames);
    Ok(Outcome {
        report: run.finish(),
        failure,
    })
}

/// Follows the room and records a sample of each stream and of this process
/// each second.
async fn record(
    run: &mut Run,
    watch: &mut VideoWatch,
    meters: &mut Meters,
    mut events: UnboundedReceiver<RoomEvent>,
    seconds: u32,
) {
    let mut ticker = Ticker::new(seconds);
    loop {
        tokio::select! {
            Some(event) = events.recv() => watch.on_event(event),
            tick = ticker.next() => {
                let Some((second, at)) = tick else { break };
                let mut samples = sample_videos(watch, meters, at).await;
                meters.sampler.refresh();
                samples.insert("process".into(), meters.sampler.own());
                run.record(second, samples);
            }
        }
    }
}

async fn sample_videos(
    watch: &VideoWatch,
    meters: &mut Meters,
    at: f64,
) -> BTreeMap<String, Sample> {
    let mut samples = BTreeMap::new();
    for (id, video) in watch.watched() {
        let inbound = video.stats().await.ok().flatten();
        let delivered = video.frames_delivered();
        let decoded = inbound.as_ref().map_or(0, |inbound| inbound.frames_decoded);
        meters.decoded = meters.decoded.max(decoded).max(delivered);
        let meter = meters.videos.entry(id.clone()).or_default();
        let mut sample = meter.sample(inbound.as_ref(), delivered, video.last_size(), at);
        sample.label("participant", &video.participant);
        samples.insert(format!("video {id}"), sample);
    }
    samples
}

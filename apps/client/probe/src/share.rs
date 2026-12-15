//! `share`: publishes one screen share with the media policy's settings and
//! measures capture and encoding.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use livekit::prelude::RoomEvent;
use partycast_client_media::capture::ScreenCapture;
use partycast_client_media::publish::{Share, publish_share};
use partycast_client_media::session::Subscriptions;
use partycast_client_media::settings::ShareSettings;

use tokio::sync::mpsc::UnboundedReceiver;

use crate::ProbeError;
use crate::cli::{ShareArgs, Source};
use crate::join::join;
use crate::meters::ShareMeter;
use crate::pattern::PatternSource;
use crate::run::{Report, Run};
use crate::system::{Sampler, Scope};
use crate::ticker::Ticker;

/// What gives the share its frames.
enum Producer {
    Screen(ScreenCapture),
    Pattern(PatternSource),
}

impl Producer {
    fn start(
        source: Source,
        share: &Share,
        settings: &ShareSettings,
        frames: Arc<AtomicU64>,
    ) -> Result<Self, ProbeError> {
        Ok(match source {
            Source::Screen => Self::Screen(ScreenCapture::start(
                share.source(),
                settings.size,
                settings.fps,
                frames,
            )?),
            Source::Pattern => Self::Pattern(PatternSource::start(
                share.clone(),
                settings.size,
                settings.fps,
                frames,
            )),
        })
    }

    fn stop(self) {
        match self {
            Self::Screen(capture) => capture.stop(),
            Self::Pattern(pattern) => pattern.stop(),
        }
    }
}

/// Runs `share`.
///
/// # Errors
/// When the settings are out of range, or the room or the screen cannot be
/// reached.
pub async fn run(args: ShareArgs) -> Result<Report, ProbeError> {
    let settings = args.settings()?;
    let sampler =
        Sampler::new(Scope::Own).map_err(|error| ProbeError::System(error.to_string()))?;
    let (room, events) = join(
        &args.connection,
        "share",
        args.seconds,
        Subscriptions::OnRequest,
    )
    .await?;
    let share = publish_share(&room, &settings).await?;
    let frames = Arc::new(AtomicU64::new(0));
    let producer = Producer::start(args.source, &share, &settings, Arc::clone(&frames))?;
    let mut run = Run::start("share", args.seconds, &args);
    let meters = Meters {
        share: ShareMeter::default(),
        sampler,
    };
    record(&mut run, &share, &frames, meters, events, args.seconds).await;
    producer.stop();
    if frames.load(Ordering::Relaxed) == 0 {
        run.note("no frame reached the share; with --source screen, check the screen-recording permission".into());
    }
    if let Err(error) = room.close().await {
        run.note(format!("leaving the room: {error}"));
    }
    Ok(run.finish())
}

/// What a share's samples are read with.
struct Meters {
    share: ShareMeter,
    sampler: Sampler,
}

/// Records a sample of the share and of this process each second.
async fn record(
    run: &mut Run,
    share: &Share,
    frames: &AtomicU64,
    mut meters: Meters,
    mut events: UnboundedReceiver<RoomEvent>,
    seconds: u32,
) {
    let mut ticker = Ticker::new(seconds);
    loop {
        tokio::select! {
            Some(_) = events.recv() => {}
            tick = ticker.next() => {
                let Some((second, at)) = tick else { break };
                let stats = share.stats().await.unwrap_or_default();
                meters.sampler.refresh();
                let captured = frames.load(Ordering::Relaxed);
                let sample = meters.share.sample(stats.outbound.as_ref(), stats.source.as_ref(), captured, at);
                let process = meters.sampler.own();
                run.record(second, BTreeMap::from([("share".into(), sample), ("process".into(), process)]));
            }
        }
    }
}

//! `voice`: publishes the default microphone through the SDK's platform audio,
//! with echo cancellation, noise suppression and gain control on, plays the
//! room's audio on the default output, and measures both directions.

use std::collections::BTreeMap;

use livekit::prelude::{LocalAudioTrack, PlatformAudio, RoomEvent};
use partycast_client_media::MediaError;
use partycast_client_media::session::Subscriptions;
use partycast_client_media::voice::{self as media_voice, Processing, RemoteAudio};
use tokio::sync::mpsc::UnboundedReceiver;

use crate::cli::VoiceArgs;
use crate::join::join;
use crate::meters::{HeardMeter, MicrophoneMeter};
use crate::record::Sample;
use crate::run::Run;
use crate::system::{Sampler, Scope};
use crate::ticker::Ticker;
use crate::{Outcome, ProbeError};

/// What the voice samples are read with.
struct Meters {
    microphone: MicrophoneMeter,
    heard: BTreeMap<String, HeardMeter>,
    sampler: Sampler,
    processing: Processing,
}

/// Runs `voice`. When the SDK cannot open the audio devices, the report says
/// so and the run fails.
///
/// # Errors
/// When the room cannot be joined or the microphone cannot be published.
pub async fn run(args: VoiceArgs) -> Result<Outcome, ProbeError> {
    let mut run = Run::start("voice", args.seconds, &args);
    match open(&mut run) {
        Ok(audio) => talk(&args, run, audio).await,
        Err(error) => Ok(Outcome {
            report: run.finish(),
            failure: Some(error.into()),
        }),
    }
}

/// Joins, publishes the microphone opened as `audio`, and records the run.
async fn talk(args: &VoiceArgs, mut run: Run, audio: PlatformAudio) -> Result<Outcome, ProbeError> {
    let sampler =
        Sampler::new(Scope::Own).map_err(|error| ProbeError::System(error.to_string()))?;
    let processing = media_voice::processing(&audio);
    let subscriptions = Subscriptions::OnRequest;
    let (room, events) = join(&args.connection, "voice", args.seconds, subscriptions).await?;
    let track = media_voice::publish_microphone(&room, &audio).await?;
    RemoteAudio::request_published(&room);
    let microphone = MicrophoneMeter::default();
    let mut meters = Meters {
        microphone,
        heard: BTreeMap::new(),
        sampler,
        processing,
    };
    record(&mut run, &track, &mut meters, events, args.seconds).await;
    if let Err(error) = room.close().await {
        run.note(format!("leaving the room: {error}"));
    }
    drop(audio);
    Ok(run.finish().into())
}

/// Opens the audio devices, and notes which there are, or why they could not
/// be opened.
fn open(run: &mut Run) -> Result<PlatformAudio, MediaError> {
    let audio = media_voice::open().inspect_err(|error| {
        run.note(format!(
            "the SDK's platform audio could not be used here: {error}"
        ));
    })?;
    let devices = media_voice::devices(&audio);
    run.note(format!("microphones: {}", devices.microphones.join("; ")));
    run.note(format!("speakers: {}", devices.speakers.join("; ")));
    Ok(audio)
}

/// Records a sample of the microphone, of each heard stream and of this process
/// each second.
async fn record(
    run: &mut Run,
    track: &LocalAudioTrack,
    meters: &mut Meters,
    mut events: UnboundedReceiver<RoomEvent>,
    seconds: u32,
) {
    let mut remote = RemoteAudio::default();
    let mut ticker = Ticker::new(seconds);
    loop {
        tokio::select! {
            Some(event) = events.recv() => remote.on_event(&event),
            tick = ticker.next() => {
                let Some((second, at)) = tick else { break };
                let mut samples = sample_audio(track, &remote, meters, at).await;
                meters.sampler.refresh();
                samples.insert("process".into(), meters.sampler.own());
                run.record(second, samples);
            }
        }
    }
}

async fn sample_audio(
    track: &LocalAudioTrack,
    remote: &RemoteAudio,
    meters: &mut Meters,
    at: f64,
) -> BTreeMap<String, Sample> {
    let stats = media_voice::microphone_stats(track)
        .await
        .unwrap_or_default();
    let mut microphone =
        meters
            .microphone
            .sample(stats.outbound.as_ref(), stats.source.as_ref(), at);
    microphone.label("echo_cancellation", meters.processing.echo_cancellation);
    microphone.label("noise_suppression", meters.processing.noise_suppression);
    microphone.label("gain_control", meters.processing.gain_control);
    let mut samples = BTreeMap::from([("microphone".to_owned(), microphone)]);
    for (id, inbound) in remote.stats().await {
        let sample = meters
            .heard
            .entry(id.clone())
            .or_default()
            .sample(inbound.as_ref(), at);
        samples.insert(format!("heard {id}"), sample);
    }
    samples
}

// The levels of the microphones in a LiveKit room, for the speaking rings (voice-activity.ts):
// each microphone subscribed, and the member's own while it is open, read through a Web
// Audio analyser, one per track, in one audio context that plays nothing. The events are
// covered here on livekit-client's own Room; the analysers by the voice end-to-end tests,
// since jsdom has no Web Audio.

import {
  type LocalTrack,
  type LocalTrackPublication,
  type Participant,
  type RemoteTrack,
  type Room,
  RoomEvent,
  Track,
  TrackEvent,
  type TrackPublication,
} from 'livekit-client';

import { ActivityMonitor, type LevelSource } from './voice-activity';

/** Reads microphones' levels. */
export interface Levels {
  /** The level of `track`, or none if it cannot be read. */
  of(track: MediaStreamTrack): LevelSource | undefined;
  close(): void;
}

export class LiveKitActivity {
  private readonly monitor: ActivityMonitor;
  /** The member's own microphone followed, whose restarts replace its track in place. */
  private own: LocalTrack | undefined;

  constructor(
    private readonly room: Room,
    changed: (speaking: ReadonlySet<string>) => void,
    private readonly levels: Levels = webAudioLevels(),
  ) {
    this.monitor = new ActivityMonitor(changed, (ms, tick) => {
      const timer = window.setInterval(() => tick(performance.now()), ms);
      return () => window.clearInterval(timer);
    });
    room
      .on(RoomEvent.TrackSubscribed, (track, _publication, participant) =>
        this.follow(participant, track),
      )
      .on(RoomEvent.TrackUnsubscribed, (track, _publication, participant) =>
        this.unfollow(participant, track.source),
      )
      .on(RoomEvent.LocalTrackPublished, (publication) => this.followOwn(publication))
      .on(RoomEvent.LocalTrackUnpublished, (publication) =>
        this.unfollow(room.localParticipant, publication.source),
      )
      // Only the member's own microphone stops while muted (stopMicTrackOnMute); another's
      // stays subscribed, silent, and is still followed when it speaks again.
      .on(RoomEvent.TrackMuted, (publication, participant) =>
        participant.isLocal ? this.unfollow(participant, publication.source) : undefined,
      )
      .on(RoomEvent.TrackUnmuted, (publication, participant) =>
        participant.isLocal ? this.followOwn(publication) : undefined,
      )
      .on(RoomEvent.Disconnected, () => this.stop());
  }

  stop(): void {
    this.monitor.stop();
    this.own?.off(TrackEvent.Restarted, this.restarted);
    this.own = undefined;
    this.levels.close();
  }

  /** Switching microphones restarts the track with a new device, and no other event. */
  private readonly restarted = (track: LocalTrack) =>
    this.follow(this.room.localParticipant, track);

  private followOwn(publication: TrackPublication | LocalTrackPublication): void {
    const track = publication.track as LocalTrack | undefined;
    if (!track || track.source !== Track.Source.Microphone) {
      return;
    }
    if (track !== this.own) {
      this.own?.off(TrackEvent.Restarted, this.restarted);
      track.on(TrackEvent.Restarted, this.restarted);
      this.own = track;
    }
    this.follow(this.room.localParticipant, track);
  }

  private follow(participant: Participant, track: RemoteTrack | Track): void {
    if (track.source !== Track.Source.Microphone || track.kind !== Track.Kind.Audio) {
      return;
    }
    const source = this.levels.of(track.mediaStreamTrack);
    if (source) {
      this.monitor.add(participant.identity, source);
    }
  }

  private unfollow(participant: Participant, source: Track.Source): void {
    if (source === Track.Source.Microphone) {
      this.monitor.remove(participant.identity);
    }
  }
}

/** RMS levels through analysers, in one audio context opened at the first. */
function webAudioLevels(): Levels {
  let context: AudioContext | undefined;
  return {
    of: (track) => {
      try {
        context ??= silentContext();
        return analysed(context, track);
      } catch (error) {
        console.error('Could not follow a microphone’s level', error);
        return undefined;
      }
    },
    close: () => {
      context?.close().catch(() => undefined);
      context = undefined;
    },
  };
}

/** Chromium's options for an audio context on no output device, not in the DOM types yet. */
type SilentOptions = AudioContextOptions & { sinkId: { type: 'none' } };

/** An audio context that only analyses, so it opens no output device. */
function silentContext(): AudioContext {
  const options: SilentOptions = { sinkId: { type: 'none' } };
  return new AudioContext(options);
}

function analysed(context: AudioContext, track: MediaStreamTrack): LevelSource {
  const input = context.createMediaStreamSource(new MediaStream([track]));
  const analyser = context.createAnalyser();
  analyser.fftSize = 256;
  input.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return {
    level: () => {
      analyser.getFloatTimeDomainData(samples);
      return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
    },
    stop: () => {
      input.disconnect();
      analyser.disconnect();
    },
  };
}

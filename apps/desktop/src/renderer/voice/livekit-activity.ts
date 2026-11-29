// The levels of the microphones in a LiveKit room, for the speaking rings (voice-activity.ts):
// each microphone subscribed, and the member's own while it is open, read through a Web
// Audio analyser, one per track, in one audio context. Covered by the voice end-to-end
// tests; jsdom has no Web Audio.

import {
  type LocalTrackPublication,
  type Participant,
  type RemoteTrack,
  type Room,
  RoomEvent,
  Track,
  type TrackPublication,
} from 'livekit-client';

import { ActivityMonitor, type LevelSource } from './voice-activity';

export class LiveKitActivity {
  private context: AudioContext | undefined;
  private readonly monitor: ActivityMonitor;

  constructor(
    private readonly room: Room,
    changed: (speaking: ReadonlySet<string>) => void,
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
      .on(RoomEvent.TrackUnmuted, (publication, participant) =>
        participant.isLocal ? this.followOwn(publication) : undefined,
      )
      .on(RoomEvent.TrackMuted, (publication, participant) =>
        this.unfollow(participant, publication.source),
      )
      .on(RoomEvent.LocalTrackUnpublished, (publication) =>
        this.unfollow(room.localParticipant, publication.source),
      )
      .on(RoomEvent.Disconnected, () => this.stop());
  }

  stop(): void {
    this.monitor.stop();
    this.context?.close().catch(() => undefined);
    this.context = undefined;
  }

  private followOwn(publication: TrackPublication | LocalTrackPublication): void {
    if (publication.track) {
      this.follow(this.room.localParticipant, publication.track);
    }
  }

  private follow(participant: Participant, track: RemoteTrack | Track): void {
    if (track.source !== Track.Source.Microphone || track.kind !== Track.Kind.Audio) {
      return;
    }
    const source = this.levelOf(track.mediaStreamTrack);
    if (source) {
      this.monitor.add(participant.identity, source);
    }
  }

  private unfollow(participant: Participant, source: Track.Source): void {
    if (source === Track.Source.Microphone) {
      this.monitor.remove(participant.identity);
    }
  }

  /** The RMS level of `track`, through an analyser; none if Web Audio refuses it. */
  private levelOf(track: MediaStreamTrack): LevelSource | undefined {
    try {
      this.context ??= new AudioContext();
      const input = this.context.createMediaStreamSource(new MediaStream([track]));
      const analyser = this.context.createAnalyser();
      analyser.fftSize = 256;
      input.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      return {
        level: () => {
          analyser.getFloatTimeDomainData(samples);
          return Math.sqrt(
            samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length,
          );
        },
        stop: () => {
          input.disconnect();
          analyser.disconnect();
        },
      };
    } catch (error) {
      console.error('Could not follow a microphone’s level', error);
      return undefined;
    }
  }
}

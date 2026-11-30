import {
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  TrackEvent,
} from 'livekit-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Levels, LiveKitActivity } from './livekit-activity';
import { SAMPLE_MS } from './voice-activity';

/** A microphone track, which restarts with a new media track as switching devices does. */
class FakeMicrophone {
  readonly source = Track.Source.Microphone;
  readonly kind = Track.Kind.Audio;
  mediaStreamTrack = {} as MediaStreamTrack;
  private readonly restarted = new Set<(track: FakeMicrophone) => void>();

  on(event: TrackEvent, listener: (track: FakeMicrophone) => void): this {
    if (event === TrackEvent.Restarted) {
      this.restarted.add(listener);
    }
    return this;
  }

  off(_event: TrackEvent, listener: (track: FakeMicrophone) => void): this {
    this.restarted.delete(listener);
    return this;
  }

  restart(): void {
    this.mediaStreamTrack = {} as MediaStreamTrack;
    for (const listener of this.restarted) {
      listener(this);
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const room = new Room();
  Object.assign(room.localParticipant, { identity: 'me' });
  const loud = new Set<MediaStreamTrack>();
  const levels: Levels = {
    of: (track) => ({ level: () => (loud.has(track) ? 0.5 : 0), stop: () => undefined }),
    close: () => undefined,
  };
  let speaking: string[] = [];
  new LiveKitActivity(
    room,
    (now) => {
      speaking = [...now].sort();
    },
    levels,
  );
  const speaks = (microphone: FakeMicrophone) => {
    loud.add(microphone.mediaStreamTrack);
    vi.advanceTimersByTime(SAMPLE_MS);
    return speaking;
  };
  return { room, speaks };
}

const ana = { identity: 'ana', isLocal: false } as RemoteParticipant;
const publicationOf = (microphone: FakeMicrophone) =>
  ({ source: Track.Source.Microphone, track: microphone }) as unknown as RemoteTrackPublication;

describe('instant speaking rings over LiveKit', () => {
  it('still hears someone after they mute and unmute', () => {
    const { room, speaks } = setup();
    const microphone = new FakeMicrophone();
    const publication = publicationOf(microphone);
    room.emit(RoomEvent.TrackSubscribed, microphone as unknown as RemoteTrack, publication, ana);
    room.emit(RoomEvent.TrackMuted, publication, ana);
    room.emit(RoomEvent.TrackUnmuted, publication, ana);
    expect(speaks(microphone)).toEqual(['ana']);
  });

  it('hears the member’s own microphone after switching to another', () => {
    const { room, speaks } = setup();
    const microphone = new FakeMicrophone();
    const publication = publicationOf(microphone) as unknown as LocalTrackPublication;
    room.emit(RoomEvent.LocalTrackPublished, publication, room.localParticipant);
    microphone.restart();
    expect(speaks(microphone)).toEqual(['me']);
  });

  it('stops hearing the member’s own microphone while it is muted', () => {
    const { room, speaks } = setup();
    const microphone = new FakeMicrophone();
    const publication = publicationOf(microphone) as unknown as LocalTrackPublication;
    room.emit(RoomEvent.LocalTrackPublished, publication, room.localParticipant);
    room.emit(RoomEvent.TrackMuted, publication, room.localParticipant);
    expect(speaks(microphone)).toEqual([]);
  });
});

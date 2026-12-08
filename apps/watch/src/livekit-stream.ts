// The watch room over livekit-client: subscribe only. The guest's token lets them receive
// and nothing else, and this code never asks for a camera, a microphone or a screen. The
// screen share's picture plays in the page's video element; its sound and the member's
// microphone play through the audio context the guest's gesture unlocked, at one volume.
// Loaded as its own chunk (main.ts); the browser tests replace this chunk with a double,
// and the real-LiveKit browser test runs it against a LiveKit container. How many watch
// comes from the room's metadata, which only the server sets (room-count.ts).

import {
  DisconnectReason,
  type RemoteAudioTrack,
  type RemoteTrack,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';

import { watchingOf } from './room-count';
import type { ConnectStream, StreamEvent, StreamTarget } from './stream';

/** The tracks the guest receives, each played where it belongs. */
class Tracks {
  readonly #audio = new Set<RemoteAudioTrack>();
  #picture: RemoteTrack | undefined;

  constructor(
    private readonly target: StreamTarget,
    private volume: number,
    private readonly onEvent: (event: StreamEvent) => void,
  ) {}

  add(track: RemoteTrack): void {
    if (track.kind === Track.Kind.Audio) {
      const audio = track as RemoteAudioTrack;
      audio.attach();
      audio.setVolume(this.volume);
      this.#audio.add(audio);
    } else if (track.source === Track.Source.ScreenShare) {
      this.#picture?.detach(this.target.video);
      this.#picture = track;
      track.attach(this.target.video);
      this.onEvent({ type: 'picture', present: true });
    }
  }

  remove(track: RemoteTrack): void {
    track.detach();
    this.#audio.delete(track as RemoteAudioTrack);
    if (track === this.#picture) {
      this.#picture = undefined;
      this.onEvent({ type: 'picture', present: false });
    }
  }

  setVolume(volume: number): void {
    this.volume = volume;
    for (const track of this.#audio) {
      track.setVolume(volume);
    }
  }
}

/** What a disconnection the guest did not ask for means. */
function endOf(reason: DisconnectReason | undefined): StreamEvent | undefined {
  switch (reason) {
    case DisconnectReason.CLIENT_INITIATED:
      return undefined;
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.PARTICIPANT_REMOVED:
      return { type: 'ended' };
    default:
      return { type: 'lost' };
  }
}

/** Reports the count in the room's `metadata`, if it is the server's. */
function reportWatching(metadata: string | undefined, onEvent: (event: StreamEvent) => void) {
  const count = watchingOf(metadata);
  if (count !== undefined) {
    onEvent({ type: 'watching', count });
  }
}

function listen(room: Room, tracks: Tracks, onEvent: (event: StreamEvent) => void): void {
  room
    .on(RoomEvent.RoomMetadataChanged, (metadata) => reportWatching(metadata, onEvent))
    .on(RoomEvent.TrackSubscribed, (track) => tracks.add(track))
    .on(RoomEvent.TrackUnsubscribed, (track) => tracks.remove(track))
    .on(RoomEvent.Reconnecting, () => onEvent({ type: 'reconnecting' }))
    .on(RoomEvent.Reconnected, () => onEvent({ type: 'reconnected' }))
    .on(RoomEvent.AudioPlaybackStatusChanged, () =>
      onEvent({ type: 'sound', blocked: !room.canPlaybackAudio }),
    )
    .on(RoomEvent.Disconnected, (reason) => {
      const event = endOf(reason);
      if (event) {
        onEvent(event);
      }
    });
}

export const connectLiveKit: ConnectStream = async ({ url, token, target, volume, onEvent }) => {
  const room = new Room({
    // One stream at the size it was sent; adaptive streaming would pause it whenever the
    // page is hidden, including in picture in picture.
    adaptiveStream: false,
    dynacast: false,
    webAudioMix: { audioContext: target.audio },
  });
  const tracks = new Tracks(target, volume, onEvent);
  listen(room, tracks, onEvent);
  try {
    await room.connect(url, token, { autoSubscribe: true });
  } catch (error) {
    await room.disconnect();
    throw error;
  }
  onEvent({ type: 'sound', blocked: !room.canPlaybackAudio });
  reportWatching(room.metadata, onEvent);
  return {
    setVolume: (level) => tracks.setVolume(level),
    startSound: () => room.startAudio(),
    disconnect: () => room.disconnect(),
  };
};

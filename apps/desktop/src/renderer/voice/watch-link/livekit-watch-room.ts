// The watch room over livekit-client (watch-room.ts, voice.md §8). The member's token
// there only publishes, so nothing is subscribed or played. It publishes copies of the
// share's own capture tracks, never opening a capture of its own: the picture scaled down
// on its own copy and encoded as watch-encoding.ts chooses, in H.264 as voice is, which
// every browser decodes, with one lower layer; the share's sound as music; and the
// microphone as voice publishes it, stopped while closed (ADR 0008). Leaving stops every
// copy, and after leaving nothing can be published again. Covered by the voice
// end-to-end tests.

import {
  AudioPresets,
  DisconnectReason,
  type LocalTrack,
  type Participant,
  Room,
  RoomEvent,
  type RoomOptions,
  Track,
  VideoPreset,
} from 'livekit-client';

import { LOWER_LAYER, type WatchVideo } from './watch-encoding';
import type { Guest, WatchRoom, WatchRoomEvents } from './watch-room';

/** A guest's identity (voice.md §8); anyone else in the room is not listed. */
const GUEST = /^guest-/;

function roomOptions(microphone: string): RoomOptions {
  return {
    adaptiveStream: false,
    // Each layer no guest receives is paused, and the whole video while nobody watches.
    dynacast: true,
    // The microphone as voice opens it (livekit-room.ts).
    audioCaptureDefaults: {
      deviceId: microphone,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    publishDefaults: { dtx: true, red: true, stopMicTrackOnMute: true },
  };
}

export function livekitWatchRoom(events: WatchRoomEvents, microphone: string): WatchRoom {
  const room = new Room(roomOptions(microphone));
  const state = { closed: false };
  listen(room, events, state);
  const sound = new SoundCopy(room, state);
  const live = <T>(run: () => Promise<T>) => (state.closed ? Promise.resolve() : run());
  return {
    connect: async (url, token) => {
      await room.connect(url, token, { autoSubscribe: false });
      events.guests(guestsOf(room));
    },
    disconnect: async () => {
      state.closed = true;
      await room.disconnect(true);
    },
    publishShare: (track, video) => live(() => publishPicture(room, track, video)),
    setShareSound: (track) => live(() => sound.set(track)),
    setMicrophone: (enabled) =>
      live(() => room.localParticipant.setMicrophoneEnabled(enabled).then(() => undefined)),
    dropMicrophone: () => live(() => dropMicrophone(room)),
    switchMicrophone: (deviceId) =>
      live(() => room.switchActiveDevice('audioinput', deviceId).then(() => undefined)),
    shareStats: async () => {
      const track = room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track;
      return (await track?.getRTCStatsReport())?.values();
    },
  };
}

/**
 * Publishes a copy of the share's picture, scaled down to `video` on the copy alone, with
 * the lower layer beneath it. A copy that cannot be scaled is sent at the share's size,
 * still within `video`'s bitrate.
 */
async function publishPicture(room: Room, track: MediaStreamTrack, video: WatchVideo) {
  const copy = track.clone();
  try {
    await copy
      .applyConstraints({
        width: { max: video.width },
        height: { max: video.height },
        frameRate: { max: video.frameRate },
      })
      .catch((error: unknown) => console.error('Could not scale the picture for guests', error));
    await room.localParticipant.publishTrack(copy, {
      source: Track.Source.ScreenShare,
      videoCodec: 'h264',
      backupCodec: false,
      simulcast: true,
      screenShareEncoding: { maxBitrate: video.bitrate, maxFramerate: video.frameRate },
      screenShareSimulcastLayers: [
        new VideoPreset(
          LOWER_LAYER.width,
          LOWER_LAYER.height,
          LOWER_LAYER.bitrate,
          LOWER_LAYER.frameRate,
        ),
      ],
      degradationPreference: 'maintain-framerate',
    });
  } catch (error) {
    copy.stop();
    throw error;
  }
}

/** The copy of the share's sound published, one change at a time. */
class SoundCopy {
  private published: LocalTrack | undefined;
  private changes: Promise<void> = Promise.resolve();

  constructor(
    private readonly room: Room,
    private readonly state: { readonly closed: boolean },
  ) {}

  /** Publishes a copy of `track` in place of the one published, or none. */
  set(track: MediaStreamTrack | undefined): Promise<void> {
    const change = this.changes.then(() => this.replace(track));
    this.changes = change.catch(() => undefined);
    return change;
  }

  private async replace(track: MediaStreamTrack | undefined): Promise<void> {
    const local = this.room.localParticipant;
    if (this.published) {
      await local.unpublishTrack(this.published, true);
      this.published = undefined;
    }
    if (!track || this.state.closed) {
      return;
    }
    const publication = await local.publishTrack(track.clone(), {
      source: Track.Source.ScreenShareAudio,
      audioPreset: AudioPresets.musicHighQualityStereo,
      forceStereo: true,
      dtx: false,
      red: false,
    });
    this.published = publication.track;
  }
}

/** Takes the microphone down, stopping it: guests no longer hear it at all. */
async function dropMicrophone(room: Room): Promise<void> {
  const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
  if (track) {
    await room.localParticipant.unpublishTrack(track, true);
  }
}

/** The guests in the room: the participants with a guest's identity, by when they joined. */
function guestsOf(room: Room): Guest[] {
  return [...room.remoteParticipants.values()]
    .filter((participant) => GUEST.test(participant.identity))
    .sort((a, b) => (a.joinedAt?.getTime() ?? 0) - (b.joinedAt?.getTime() ?? 0))
    .map((participant: Participant) => ({
      identity: participant.identity,
      name: participant.name ?? '',
    }));
}

function listen(room: Room, events: WatchRoomEvents, state: { readonly closed: boolean }) {
  const guests = () => events.guests(guestsOf(room));
  room
    .on(RoomEvent.Reconnecting, () => events.state('reconnecting'))
    .on(RoomEvent.SignalReconnecting, () => events.state('reconnecting'))
    .on(RoomEvent.Reconnected, () => {
      events.state('connected');
      guests();
    })
    .on(RoomEvent.Disconnected, (reason) => {
      if (!state.closed) {
        events.ended(endOf(reason));
      }
    })
    .on(RoomEvent.ParticipantConnected, guests)
    .on(RoomEvent.ParticipantDisconnected, guests)
    .on(RoomEvent.ParticipantNameChanged, guests);
}

/** The server deleted the room or took the member out: the link ended there. */
function endOf(reason: DisconnectReason | undefined) {
  return reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.PARTICIPANT_REMOVED
    ? 'ended'
    : 'lost';
}

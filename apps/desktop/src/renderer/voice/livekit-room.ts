// The voice room over livekit-client (docs/architecture.md, media policy): Opus with DTX,
// noise suppression and echo cancellation; `autoSubscribe` off, so only microphones are
// subscribed here and screen shares stay the viewer's to choose; audio mixed through Web
// Audio, so volumes can go above 100%, and each screen share's sound has its own; and who
// speaks, from LiveKit and from the levels heard here. The microphone track stops whenever the member is
// muted, deafened or not holding push-to-talk (ADR 0008). Covered by the voice end-to-end
// tests.

import {
  ConnectionQuality,
  ConnectionState,
  DisconnectReason,
  type Participant,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  type RoomOptions,
  Track,
} from 'livekit-client';

import { AUDIENCE_TOPIC } from './audience';
import { workerBlur } from './blur/worker-blur';
import { onlyChanges } from './identities';
import { LiveKitActivity } from './livekit-activity';
import { LiveKitCamera } from './livekit-camera';
import { LiveKitShares } from './livekit-shares';
import { LiveKitVideos } from './livekit-videos';
import type { AudioDevice, Quality, RoomDevices, RoomEnd, RoomEvents, VoiceRoom } from './room';
import { VoiceMeter } from './stats';
import { speakersOf } from './voice-activity';

const QUALITY: Readonly<Record<ConnectionQuality, Quality>> = {
  [ConnectionQuality.Excellent]: 'excellent',
  [ConnectionQuality.Good]: 'good',
  [ConnectionQuality.Poor]: 'poor',
  [ConnectionQuality.Lost]: 'lost',
  [ConnectionQuality.Unknown]: 'unknown',
};

/** Why LiveKit disconnected, for a session the member did not end. */
function endOf(reason: DisconnectReason | undefined): RoomEnd {
  switch (reason) {
    case DisconnectReason.ROOM_DELETED:
      return 'channel_gone';
    case DisconnectReason.PARTICIPANT_REMOVED:
      return 'removed';
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'replaced';
    default:
      return 'lost';
  }
}

function roomOptions(devices: RoomDevices): RoomOptions {
  return {
    adaptiveStream: true,
    dynacast: true,
    webAudioMix: true,
    audioCaptureDefaults: {
      deviceId: devices.microphone,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    audioOutput: { deviceId: devices.speaker },
    // Privacy over latency (ADR 0008): a muted microphone is stopped, not just silenced, so
    // the system's microphone indicator goes off. Unmuting, and each push-to-talk press,
    // opens the device again, which costs some tens of milliseconds before audio flows.
    publishDefaults: { dtx: true, red: true, stopMicTrackOnMute: true },
  };
}

/** A voice room; `made`, if given, sees its LiveKit room, for the test hooks (test-hooks.ts). */
export function livekitRoom(
  events: RoomEvents,
  devices: RoomDevices,
  made?: (room: Room) => void,
): VoiceRoom {
  const room = new Room(roomOptions(devices));
  made?.(room);
  const playback = new Playback(room);
  const videos = new LiveKitVideos(room, events);
  const camera = cameraOf(room, events);
  const media = { ...new LiveKitShares(room, events).port(), ...videos.port(), ...camera };
  const meter = new VoiceMeter();
  let leaving = false;
  listen(room, { ...events, speakers: speakersHeard(room, events) }, playback, () => leaving);
  return {
    connect: async (url, token) => {
      await room.connect(url, token, { autoSubscribe: false });
      subscribeMicrophones(room);
      videos.report();
    },
    disconnect: async () => {
      leaving = true;
      void camera.setCamera(undefined);
      await room.disconnect();
    },
    setMicrophone: (enabled) =>
      room.localParticipant.setMicrophoneEnabled(enabled).then(() => undefined),
    switchDevice: (kind, deviceId) =>
      room.switchActiveDevice(kindOf(kind), deviceId).then(() => undefined),
    setVolume: (identity, volume) => playback.setVolume(identity, volume),
    setStreamVolume: (identity, volume) => playback.setStreamVolume(identity, volume),
    setDeafened: (deafened) => playback.setDeafened(deafened),
    stats: () => collectStats(room, meter),
    identity: () => room.localParticipant.identity,
    sendData: (payload, to) =>
      room.localParticipant.publishData(payload, {
        reliable: true,
        topic: AUDIENCE_TOPIC,
        ...(to ? { destinationIdentities: [...to] } : {}),
      }),
    ...media,
  };
}

/**
 * Who speaks: LiveKit's active speakers, which the server measures, with those whose
 * microphone the member hears speaking now (voice-activity.ts), which comes sooner.
 */
function speakersHeard(room: Room, events: RoomEvents): RoomEvents['speakers'] {
  let fromLiveKit: readonly string[] = [];
  let heard: ReadonlySet<string> = new Set();
  const speakers = onlyChanges(events.speakers);
  const emit = () => speakers(speakersOf(fromLiveKit, heard));
  new LiveKitActivity(room, (speaking) => {
    heard = speaking;
    emit();
  });
  return (identities) => {
    fromLiveKit = identities;
    emit();
  };
}

const kindOf = (kind: AudioDevice) => (kind === 'microphone' ? 'audioinput' : 'audiooutput');

/** The member's camera, published through the room's local participant. */
function cameraOf(room: Room, events: RoomEvents) {
  const local = room.localParticipant;
  const camera = new LiveKitCamera(
    {
      publishTrack: (track, options) => local.publishTrack(track, options),
      unpublishTrack: (track, stop) => local.unpublishTrack(track, stop),
      getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
      blur: workerBlur,
    },
    events,
  );
  return camera.port();
}

/** The stats reports of the microphone sent and of every microphone heard. */
async function collectStats(room: Room, meter: VoiceMeter) {
  const microphone = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
  const heard = [...room.remoteParticipants.values()].map(
    (participant) => participant.getTrackPublication(Track.Source.Microphone)?.track,
  );
  const report = async (track: { getRTCStatsReport(): Promise<RTCStatsReport | undefined> }) =>
    (await track.getRTCStatsReport())?.values() ?? [];
  const [sent, ...received] = await Promise.all(
    [microphone, ...heard].map((track) => (track ? report(track) : Promise.resolve([]))),
  );
  return meter.measure(sent ?? [], received);
}

/**
 * The audio heard: each participant's microphone at their volume and their screen share's
 * sound at its own (ADR 0018), or silence while deafened.
 */
class Playback {
  private readonly volumes = new Map<string, number>();
  private readonly streamVolumes = new Map<string, number>();
  private readonly playing = new Set<RemoteTrack>();
  private deafened = false;

  constructor(private readonly room: Room) {}

  setVolume(identity: string, volume: number): void {
    this.volumes.set(identity, volume);
    const participant = this.room.remoteParticipants.get(identity);
    if (participant) {
      this.apply(participant);
    }
  }

  setStreamVolume(identity: string, volume: number): void {
    this.streamVolumes.set(identity, volume);
    const participant = this.room.remoteParticipants.get(identity);
    if (participant) {
      this.apply(participant);
    }
  }

  setDeafened(deafened: boolean): void {
    this.deafened = deafened;
    for (const participant of this.room.remoteParticipants.values()) {
      this.apply(participant);
    }
  }

  play(track: RemoteTrack, participant: RemoteParticipant): void {
    if (track.kind === Track.Kind.Audio) {
      track.attach();
      this.playing.add(track);
      this.apply(participant);
    }
  }

  stop(track: RemoteTrack): void {
    track.detach();
    this.playing.delete(track);
  }

  stopAll(): void {
    for (const track of this.playing) {
      track.detach();
    }
    this.playing.clear();
  }

  /** Their microphone and their screen share's sound, each at its volume; none deafened. */
  private apply(participant: RemoteParticipant): void {
    const { identity } = participant;
    const volume = this.volumes.get(identity) ?? 1;
    const stream = this.streamVolumes.get(identity) ?? 1;
    participant.setVolume(this.deafened ? 0 : volume, Track.Source.Microphone);
    participant.setVolume(this.deafened ? 0 : stream, Track.Source.ScreenShareAudio);
  }
}

function listen(room: Room, events: RoomEvents, playback: Playback, leaving: () => boolean) {
  const speakers = onlyChanges(events.speakers);
  room
    .on(RoomEvent.ConnectionStateChanged, (state) => {
      if (state !== ConnectionState.Disconnected) {
        events.state(state === ConnectionState.Connected ? 'connected' : stateOf(state));
      }
    })
    .on(RoomEvent.Disconnected, (reason) => {
      playback.stopAll();
      events.state('disconnected', leaving() ? undefined : endOf(reason));
    })
    .on(RoomEvent.ActiveSpeakersChanged, (active: Participant[]) =>
      speakers(active.map((speaker) => speaker.identity)),
    )
    .on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
      if (participant.isLocal) {
        events.quality(QUALITY[quality]);
      }
    })
    .on(RoomEvent.TrackPublished, subscribeIfMicrophone)
    .on(RoomEvent.TrackSubscribed, (track, _publication, participant) =>
      playback.play(track, participant),
    )
    .on(RoomEvent.TrackUnsubscribed, (track) => playback.stop(track))
    .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
      if (participant && topic === AUDIENCE_TOPIC) {
        events.data(participant.identity, payload);
      }
    })
    .on(RoomEvent.ParticipantConnected, (participant) => events.arrived(participant.identity))
    .on(RoomEvent.ParticipantDisconnected, (participant) => events.departed(participant.identity));
}

/** A resume restores the signal connection only; a reconnect starts over (room.ts). */
function stateOf(state: ConnectionState): 'connecting' | 'resuming' | 'reconnecting' {
  if (state === ConnectionState.Connecting) {
    return 'connecting';
  }
  return state === ConnectionState.SignalReconnecting ? 'resuming' : 'reconnecting';
}

function subscribeIfMicrophone(publication: RemoteTrackPublication): void {
  if (publication.source === Track.Source.Microphone) {
    publication.setSubscribed(true);
  }
}

/** Subscribes to the microphones published before the member arrived. */
function subscribeMicrophones(room: Room): void {
  for (const participant of room.remoteParticipants.values()) {
    for (const publication of participant.trackPublications.values()) {
      subscribeIfMicrophone(publication);
    }
  }
}

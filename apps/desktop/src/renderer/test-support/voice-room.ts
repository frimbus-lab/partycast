// A test double of the voice room: records what the session asks of it, and lets a test
// play LiveKit's part, its connection states, speakers and quality.

import { vi } from 'vitest';

import type {
  RoomDevices,
  RoomEvents,
  RoomFactory,
  ShareTracks,
  VoiceRoom,
  VoiceStats,
} from '../voice/room';

export class FakeRoom implements VoiceRoom {
  /** What `connect` does: resolve, or reject as an unreachable server does. */
  connectResult: Promise<void> = Promise.resolve();
  microphoneResult: () => Promise<void> = () => Promise.resolve();
  /** What publishing a screen share does: resolve, or reject as a failed capture does. */
  shareResult: () => Promise<void> = () => Promise.resolve();
  /** What turning the camera on does: resolve, or reject as a refused camera does. */
  cameraResult: () => Promise<void> = () => Promise.resolve();
  statsResult: VoiceStats = {};
  /** The video element each video is shown in, by `<kind>:<identity>`. */
  readonly shown = new Map<string, HTMLVideoElement>();
  /** The elements showing the member's own camera. */
  readonly previews = new Set<HTMLVideoElement>();
  /** The elements showing the member's own screen share. */
  readonly sharePreviews = new Set<HTMLVideoElement>();
  /** What `videoStats` reports, by `<kind>:<identity>`. */
  videoReports = new Map<string, Iterable<unknown>>();

  constructor(
    readonly events: RoomEvents,
    readonly devices: RoomDevices,
  ) {}

  readonly connect = vi.fn<VoiceRoom['connect']>(() => this.connectResult);
  readonly disconnect = vi.fn<VoiceRoom['disconnect']>(() => Promise.resolve());
  /** Whether the microphone is open in LiveKit: from an opening that worked to a close. */
  microphoneLive = false;
  readonly setMicrophone = vi.fn<VoiceRoom['setMicrophone']>(async (enabled) => {
    if (!enabled) {
      this.microphoneLive = false;
    }
    try {
      await this.microphoneResult();
    } catch (error) {
      this.microphoneLive = false;
      throw error;
    }
    this.microphoneLive = enabled;
  });
  readonly switchDevice = vi.fn<VoiceRoom['switchDevice']>(() => Promise.resolve());
  readonly setVolume = vi.fn<VoiceRoom['setVolume']>();
  readonly setStreamVolume = vi.fn<VoiceRoom['setStreamVolume']>();
  readonly setDeafened = vi.fn<VoiceRoom['setDeafened']>();
  readonly stats = vi.fn<VoiceRoom['stats']>(() => Promise.resolve(this.statsResult));
  readonly setScreenShare = vi.fn<VoiceRoom['setScreenShare']>((share) =>
    share ? this.shareResult() : Promise.resolve(),
  );
  readonly setShareBitrate = vi.fn<VoiceRoom['setShareBitrate']>(() => Promise.resolve());
  /** The share's capture tracks, as a test sets them. */
  tracks: ShareTracks = {};
  readonly shareTracks = vi.fn<VoiceRoom['shareTracks']>(() => this.tracks);
  /** What `shareStats` reports: the stats of the share's video, or none. */
  shareReport: () => Promise<Iterable<unknown> | undefined> = () => Promise.resolve(undefined);
  readonly shareStats = vi.fn<VoiceRoom['shareStats']>(() => this.shareReport());
  /** What publishing an application's sound does: resolve, or reject. */
  soundResult: () => Promise<void> = () => Promise.resolve();
  readonly setShareSound = vi.fn<VoiceRoom['setShareSound']>((track) =>
    track ? this.soundResult() : Promise.resolve(),
  );
  readonly setCamera = vi.fn<VoiceRoom['setCamera']>((deviceId) =>
    deviceId === undefined ? Promise.resolve() : this.cameraResult(),
  );
  readonly previewCamera = vi.fn<VoiceRoom['previewCamera']>((video) => {
    this.previews.add(video);
    return () => this.previews.delete(video);
  });
  readonly previewShare = vi.fn<VoiceRoom['previewShare']>((video) => {
    this.sharePreviews.add(video);
    return () => this.sharePreviews.delete(video);
  });
  readonly watchVideo = vi.fn<VoiceRoom['watchVideo']>((identity, kind, video) => {
    this.shown.set(`${kind}:${identity}`, video);
    return () => this.shown.delete(`${kind}:${identity}`);
  });
  readonly identity = vi.fn<VoiceRoom['identity']>(() => '1');
  /** Each audience message sent, decoded, with whom it was sent to. */
  readonly sendData = vi.fn<VoiceRoom['sendData']>(() => Promise.resolve());
  readonly videoStats = vi.fn<VoiceRoom['videoStats']>(() => Promise.resolve(this.videoReports));

  /** The device the camera was last turned on with, or `undefined` once off. */
  get camera(): string | undefined {
    return this.setCamera.mock.lastCall?.[0];
  }

  /** The microphone's latest state, as the session last set it. */
  get microphoneOpen(): boolean | undefined {
    return this.setMicrophone.mock.lastCall?.[0];
  }
}

/** A room factory that keeps every room it made, newest last. */
export class FakeRooms {
  readonly made: FakeRoom[] = [];
  /** Applied to each new room before the session uses it. */
  prepare: (room: FakeRoom) => void = () => undefined;

  readonly create: RoomFactory = (events, devices) => {
    const room = new FakeRoom(events, devices);
    this.prepare(room);
    this.made.push(room);
    return room;
  };

  get last(): FakeRoom {
    const room = this.made.at(-1);
    if (!room) {
      throw new Error('No room was made');
    }
    return room;
  }
}

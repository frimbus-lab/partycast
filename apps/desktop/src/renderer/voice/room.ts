// The media connection of one voice session, behind a port: `livekit-room.ts` adapts
// livekit-client to it, and tests pass a double, so the session's logic runs without
// WebRTC. Participants are named by identity, the member id in decimal (voice.md §2).

import type { MediaSource } from '@partycast/protocol';

import type { SharePreset } from '../../shared/capture';
import type { VideoKind } from './videos';

/**
 * Where the room stands. LiveKit reconnects by itself: `resuming` restores the signal
 * connection while media keeps flowing; `reconnecting` starts the connection over, and
 * publishes the member's tracks again.
 */
export type RoomState = 'connecting' | 'connected' | 'resuming' | 'reconnecting' | 'disconnected';

/** Why LiveKit ended a session the member did not leave. */
export type RoomEnd =
  /** The voice channel was deleted. */
  | 'channel_gone'
  /** The server disconnected the member: they joined voice somewhere else, or were removed. */
  | 'removed'
  /** The member joined the same channel from another device. */
  | 'replaced'
  /** The connection was lost and LiveKit could not get it back. */
  | 'lost';

/** How LiveKit rates the member's connection. */
export type Quality = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';

export type AudioDevice = 'microphone' | 'speaker';

export interface RoomEvents {
  state(state: RoomState, end?: RoomEnd): void;
  /** Identities of the participants speaking now, the member's own included. */
  speakers(identities: readonly string[]): void;
  quality(quality: Quality): void;
  /** The member's own screen share started or stopped, as when the shared window closed. */
  sharing(sharing: boolean): void;
  /** Identities of the other participants sharing a screen. */
  shares(identities: readonly string[]): void;
  /**
   * Another participant, still in the room, stopped publishing a video on purpose, or its
   * source ended; unlike a participant who leaves, as a reconnect does, it is not coming back.
   */
  ended(identity: string, kind: VideoKind): void;
  /** Of those sharing a screen, the identities whose share carries its sound. */
  audible(identities: readonly string[]): void;
  /** Another participant sent an audience message (voice.md §7). */
  data(from: string, payload: Uint8Array): void;
  /** Another participant joined the room, as LiveKit tells this one, after it connected. */
  arrived(identity: string): void;
  /** Another participant left the room. */
  departed(identity: string): void;
  /** The member's own camera stopped by itself: unplugged, or taken by the system. */
  cameraLost(): void;
  /** The blur of the member's camera stopped working, so the camera went off (ADR 0037). */
  blurFailed(): void;
  /** The blur has fallen behind the camera for a while, or caught up again. */
  blurSlow(slow: boolean): void;
  /** Identities of the other participants with their camera on. */
  cameras(identities: readonly string[]): void;
  /** What the member may publish now, when the server changes it (voice.md §6). */
  sources(sources: readonly MediaSource[]): void;
}

/** A screen share to publish: the source chosen in the picker, with its audio or not. */
export interface ScreenShare {
  readonly audio: boolean;
  /** The quality preset chosen in the picker: the capture's size and rate, and the bitrate. */
  readonly preset: SharePreset;
}

/** The capture tracks of the member's live share. */
export interface ShareTracks {
  readonly video?: MediaStreamTrack | undefined;
  readonly audio?: MediaStreamTrack | undefined;
}

/** What the voice statistics section of the network panel shows. */
export interface VoiceStats {
  /** Milliseconds to the media server and back. */
  readonly roundTrip?: number;
  /** Milliseconds of jitter in the audio received. */
  readonly jitter?: number;
  /** Share of the audio sent that was lost, 0 to 1. */
  readonly sentLoss?: number;
  /** Share of the audio received that was lost, 0 to 1. */
  readonly receivedLoss?: number;
}

export interface VoiceRoom {
  /** Connects with a LiveKit token; rejects when the room cannot be reached. */
  connect(url: string, token: string): Promise<void>;
  disconnect(): Promise<void>;
  /** Opens or closes the microphone; rejects when it cannot be opened. */
  setMicrophone(enabled: boolean): Promise<void>;
  /** Uses another microphone or speakers; `default` is the system's. */
  switchDevice(kind: AudioDevice, deviceId: string): Promise<void>;
  /** How loud a participant plays, 0 to 2; kept for participants who arrive later. */
  setVolume(identity: string, volume: number): void;
  /**
   * How loud a participant's screen share plays, 0 to 1, with 0 for muted; kept while the
   * room lasts. The sound stays subscribed while muted (ADR 0018), so unmuting is instant.
   */
  setStreamVolume(identity: string, volume: number): void;
  /** Silences or restores everyone the member hears. */
  setDeafened(deafened: boolean): void;
  stats(): Promise<VoiceStats>;
  /**
   * Shares the source the person just chose in the picker, or stops sharing; rejects when
   * the share cannot start.
   */
  setScreenShare(share: ScreenShare | undefined): Promise<void>;
  /** Changes the bitrate of the live screen share. */
  setShareBitrate(bitrate: number): Promise<void>;
  /**
   * The WebRTC stats report of the video of the live screen share, for the note on how it
   * is going (share-health.ts); `undefined` while nothing is shared.
   */
  shareStats(): Promise<Iterable<unknown> | undefined>;
  /**
   * The tracks of the live share, its picture and its sound if it has any, for a watch
   * link to publish copies of (voice.md §8); none while nothing is shared.
   */
  shareTracks(): ShareTracks;
  /**
   * Publishes `track`, one application's sound (ADR 0027), as the live share's audio, or
   * takes it down with `undefined`; rejects when it cannot be published.
   */
  setShareSound(track: MediaStreamTrack | undefined): Promise<void>;
  /**
   * Turns the camera on with `deviceId` (`default` for the system's), replacing one
   * already on, or off with `undefined`: off stops the device, never just mutes it. With
   * `blur`, only blurred frames are sent (ADR 0037). Rejects when the camera cannot be
   * opened or published, and with `BlurUnavailable` when blur cannot start.
   */
  setCamera(deviceId: string | undefined, blur?: boolean): Promise<void>;
  /** Shows the member's own camera in `video` while it is on; returns how to stop. */
  previewCamera(video: HTMLVideoElement): () => void;
  /** Shows the member's own screen share in `video`, without sound; returns how to stop. */
  previewShare(video: HTMLVideoElement): () => void;
  /**
   * Shows a participant's screen share, with its audio, or camera in `video`, subscribing
   * while any element shows it (media policy: viewers subscribe explicitly). Returns the
   * function that stops showing it there.
   */
  watchVideo(identity: string, kind: VideoKind, video: HTMLVideoElement): () => void;
  /**
   * The WebRTC stats reports of the videos shown now and subscribed, by `videoKey` with the
   * identity, for the stream statistics and the downlink warning (stream-stats.ts).
   */
  videoStats(): Promise<ReadonlyMap<string, Iterable<unknown>>>;
  /** The member's identity in the room, once connected. */
  identity(): string;
  /**
   * Sends an audience message reliably to the participants `to` names, or to everyone;
   * rejects when it cannot be sent.
   */
  sendData(payload: Uint8Array<ArrayBuffer>, to: readonly string[] | undefined): Promise<void>;
}

/** The devices a room starts with: device ids, `default` for the system's. */
export interface RoomDevices {
  readonly microphone: string;
  readonly speaker: string;
}

export type RoomFactory = (events: RoomEvents, devices: RoomDevices) => VoiceRoom;

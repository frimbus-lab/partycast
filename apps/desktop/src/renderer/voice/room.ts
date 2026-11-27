// The media connection of one voice session, behind a port: `livekit-room.ts` adapts
// livekit-client to it, and tests pass a double, so the session's logic runs without
// WebRTC. Participants are named by identity, the member id in decimal (voice.md §2).

/** Where the room stands. LiveKit reconnects by itself, through `reconnecting`. */
export type RoomState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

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
  /** Silences or restores everyone the member hears. */
  setDeafened(deafened: boolean): void;
  stats(): Promise<VoiceStats>;
}

/** The devices a room starts with: device ids, `default` for the system's. */
export interface RoomDevices {
  readonly microphone: string;
  readonly speaker: string;
}

export type RoomFactory = (events: RoomEvents, devices: RoomDevices) => VoiceRoom;

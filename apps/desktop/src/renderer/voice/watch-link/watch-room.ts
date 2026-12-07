// The second LiveKit connection of a watch link, behind a port: the watch room, where the
// member publishes their share a second time for browser guests (voice.md §8, ADR 0038).
// `livekit-watch-room.ts` adapts livekit-client to it, and tests pass a double. The member
// only publishes there: the token subscribes to nothing.

import type { WatchVideo } from './watch-encoding';

/** A browser guest in the watch room: their identity and the name they typed. */
export interface Guest {
  /** `guest-` and 26 characters of base32 (voice.md §8); never a member's id. */
  readonly identity: string;
  /** What a stranger typed: shown as text, never as markup. */
  readonly name: string;
}

/**
 * Why the watch room ended without the member ending it: the server deleted it or took
 * the member out (the link ended there), or the connection was lost for good.
 */
export type WatchRoomEnd = 'ended' | 'lost';

export interface WatchRoomEvents {
  /** The connection is up, or LiveKit is restoring it. */
  state(state: 'connected' | 'reconnecting'): void;
  /** The room is gone for this member; nothing comes back on its own. */
  ended(end: WatchRoomEnd): void;
  /** The guests in the room now, in the order they joined. */
  guests(guests: readonly Guest[]): void;
}

export interface WatchRoom {
  /** Connects with the link's publish token; rejects when the room cannot be reached. */
  connect(url: string, token: string): Promise<void>;
  /** Leaves the room, stopping every track it published. */
  disconnect(): Promise<void>;
  /**
   * Publishes a copy of `track`, the share's own capture, encoded as `video` says; the
   * share in voice keeps its own track and encoder. Rejects when it cannot be published.
   */
  publishShare(track: MediaStreamTrack, video: WatchVideo): Promise<void>;
  /** Publishes a copy of `track`, the share's sound, or takes it down with `undefined`. */
  setShareSound(track: MediaStreamTrack | undefined): Promise<void>;
  /**
   * Opens or closes the member's microphone here, exactly as in voice (microphone-control.ts);
   * closed, the device is stopped. Rejects when it cannot be opened.
   */
  setMicrophone(enabled: boolean): Promise<void>;
  /** Unpublishes the microphone altogether: guests no longer hear it at all. */
  dropMicrophone(): Promise<void>;
  /** Uses another microphone from now on; a closed one stays closed. */
  switchMicrophone(deviceId: string): Promise<void>;
  /** The WebRTC stats report of the video published here, for the share's health note. */
  shareStats(): Promise<Iterable<unknown> | undefined>;
}

/** Makes a watch room that opens the microphone `microphone` (`default` for the system's). */
export type WatchRoomFactory = (events: WatchRoomEvents, microphone: string) => WatchRoom;

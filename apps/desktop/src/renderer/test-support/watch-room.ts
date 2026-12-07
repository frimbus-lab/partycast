// A test double of a watch link's room: records what the watch link asks of it, keeps
// what is published there as a real room would, and lets a test play LiveKit's part, its
// connection, its end and the guests who come and go.

import { vi } from 'vitest';

import type { WatchRoom, WatchRoomEvents, WatchRoomFactory } from '../voice/watch-link/watch-room';

export class FakeWatchRoom implements WatchRoom {
  /** What `connect` does: resolve, or reject as an unreachable room does. */
  connectResult: () => Promise<void> = () => Promise.resolve();
  /** What publishing the picture does: resolve, or reject. */
  publishResult: () => Promise<void> = () => Promise.resolve();
  /** What opening the microphone does: resolve, or reject as a refused device does. */
  microphoneResult: () => Promise<void> = () => Promise.resolve();
  /** The microphone is published here, and whether it is open: what guests could hear. */
  microphone: 'none' | 'open' | 'closed' = 'none';
  /** The share's sound track whose copy is published, if any. */
  sound: MediaStreamTrack | undefined;
  /** The microphone device it opens. */
  device: string;
  disconnected = false;

  constructor(
    readonly events: WatchRoomEvents,
    microphone: string,
  ) {
    this.device = microphone;
  }

  readonly connect = vi.fn<WatchRoom['connect']>(() => this.connectResult());
  readonly disconnect = vi.fn<WatchRoom['disconnect']>(() => {
    this.disconnected = true;
    this.microphone = 'none';
    this.sound = undefined;
    return Promise.resolve();
  });
  readonly publishShare = vi.fn<WatchRoom['publishShare']>(() => this.publishResult());
  readonly setShareSound = vi.fn<WatchRoom['setShareSound']>((track) => {
    this.sound = track;
    return Promise.resolve();
  });
  readonly setMicrophone = vi.fn<WatchRoom['setMicrophone']>(async (enabled) => {
    if (this.disconnected) {
      return;
    }
    if (enabled) {
      await this.microphoneResult();
    }
    this.microphone = enabled ? 'open' : this.microphone === 'none' ? 'none' : 'closed';
  });
  readonly dropMicrophone = vi.fn<WatchRoom['dropMicrophone']>(() => {
    this.microphone = 'none';
    return Promise.resolve();
  });
  readonly switchMicrophone = vi.fn<WatchRoom['switchMicrophone']>((deviceId) => {
    this.device = deviceId;
    return Promise.resolve();
  });
  /** What `shareStats` reports. */
  report: Iterable<unknown> | undefined;
  readonly shareStats = vi.fn<WatchRoom['shareStats']>(() => Promise.resolve(this.report));
}

/** A watch room factory that keeps every room it made, newest last. */
export class FakeWatchRooms {
  readonly made: FakeWatchRoom[] = [];
  /** Applied to each new room before the watch link uses it. */
  prepare: (room: FakeWatchRoom) => void = () => undefined;

  readonly create: WatchRoomFactory = (events, microphone) => {
    const room = new FakeWatchRoom(events, microphone);
    this.prepare(room);
    this.made.push(room);
    return room;
  };

  get last(): FakeWatchRoom {
    const room = this.made.at(-1);
    if (!room) {
      throw new Error('No watch room was made');
    }
    return room;
  }
}

/** For tests that make no watch link: the server's calls refuse, and no room is made. */
export const NO_WATCH_LINKS = {
  createWatchLink: () =>
    Promise.resolve({ ok: false as const, reason: 'feature_disabled' as const }),
  endWatchLink: () => Promise.resolve({ ok: true as const, value: null }),
};

/** A watch room factory for tests that make none. */
export const noWatchRoom: WatchRoomFactory = () => {
  throw new Error('This test makes no watch room');
};

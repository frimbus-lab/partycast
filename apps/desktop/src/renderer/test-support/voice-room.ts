// A test double of the voice room: records what the session asks of it, and lets a test
// play LiveKit's part, its connection states, speakers and quality.

import { vi } from 'vitest';

import type { RoomDevices, RoomEvents, RoomFactory, VoiceRoom, VoiceStats } from '../voice/room';

export class FakeRoom implements VoiceRoom {
  /** What `connect` does: resolve, or reject as an unreachable server does. */
  connectResult: Promise<void> = Promise.resolve();
  microphoneResult: () => Promise<void> = () => Promise.resolve();
  statsResult: VoiceStats = {};

  constructor(
    readonly events: RoomEvents,
    readonly devices: RoomDevices,
  ) {}

  readonly connect = vi.fn<VoiceRoom['connect']>(() => this.connectResult);
  readonly disconnect = vi.fn<VoiceRoom['disconnect']>(() => Promise.resolve());
  readonly setMicrophone = vi.fn<VoiceRoom['setMicrophone']>(() => this.microphoneResult());
  readonly switchDevice = vi.fn<VoiceRoom['switchDevice']>(() => Promise.resolve());
  readonly setVolume = vi.fn<VoiceRoom['setVolume']>();
  readonly setDeafened = vi.fn<VoiceRoom['setDeafened']>();
  readonly stats = vi.fn<VoiceRoom['stats']>(() => Promise.resolve(this.statsResult));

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

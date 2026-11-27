// A test double of the media port: devices a test plugs in and out, and the answer the
// person gives when asked for the microphone or camera.

import { vi } from 'vitest';

import type { Access, ListedDevice, MediaPort, MediaType } from '../devices/media';

export class FakeMedia implements MediaPort {
  devices: ListedDevice[] = [];
  /** What the person answers for the microphone (`audio`) and the camera (`video`). */
  answers: Record<MediaType, Access> = { audio: 'granted', video: 'granted' };
  private readonly listeners = new Set<() => void>();

  readonly ask = vi.fn<MediaPort['ask']>((type) => Promise.resolve(this.answers[type]));
  readonly list = vi.fn<MediaPort['list']>(() => Promise.resolve([...this.devices]));
  readonly onChange = vi.fn<MediaPort['onChange']>((listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  });

  /** Replaces the devices, as plugging some in or out does, and says so. */
  plug(devices: ListedDevice[]): void {
    this.devices = devices;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

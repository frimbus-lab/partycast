// A test double of one application's sound (voice/app-audio/app-sound.ts): it starts as
// the test says, and lets the test report the main process's status.

import { vi } from 'vitest';

import type { AppAudioStatus } from '../../shared/app-audio';
import type { AppSoundPort, AppSoundStart } from '../voice/app-audio/app-sound';

export class FakeAppSound implements AppSoundPort {
  private readonly listeners = new Set<(status: AppAudioStatus) => void>();
  /** What `start` resolves with; a track by default. */
  result: () => Promise<AppSoundStart> = () =>
    Promise.resolve({ ok: true, track: { kind: 'audio' } as MediaStreamTrack });

  readonly start = vi.fn<AppSoundPort['start']>(() => this.result());
  readonly stop = vi.fn<AppSoundPort['stop']>();

  onStatus(listener: (status: AppAudioStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reports a status, as the main process does. */
  report(status: AppAudioStatus): void {
    for (const listener of this.listeners) {
      listener(status);
    }
  }
}

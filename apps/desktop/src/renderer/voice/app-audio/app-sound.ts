// One application's sound for the share (ADR 0027), as the voice session sees it: start
// the sound the person chose in the picker and get a track to publish, stop it, and hear
// when it fails. The bridge opens it (the main process starts the helper); its port
// arrives on the window and goes to the AudioWorklet (track.ts).

import type { DesktopApi } from '../../../shared/api';
import type { AppAudioFailure, AppAudioStatus } from '../../../shared/app-audio';
import type { AppAudioTrack } from './track';

/** Why the sound did not start: the main process's reasons, or none chosen. */
export type AppSoundFailure = AppAudioFailure | 'notChosen';

export type AppSoundStart =
  | { readonly ok: true; readonly track: MediaStreamTrack }
  | { readonly ok: false; readonly reason: AppSoundFailure };

export interface AppSoundPort {
  start(): Promise<AppSoundStart>;
  /** Stops the sound, if any. */
  stop(): void;
  /** Calls `listener` as the capture runs or fails; returns how to stop listening. */
  onStatus(listener: (status: AppAudioStatus) => void): () => void;
}

/** How long the port may take to arrive after the main process opened the sound. */
export const PORT_TIMEOUT_MS = 5_000;

export interface AppSoundDeps {
  readonly bridge: DesktopApi['appAudio'];
  nextPort(timeoutMs: number, signal: AbortSignal): Promise<MessagePort>;
  track(port: MessagePort): Promise<AppAudioTrack>;
}

export class AppSound implements AppSoundPort {
  private current: AppAudioTrack | undefined;

  constructor(private readonly deps: AppSoundDeps) {}

  async start(): Promise<AppSoundStart> {
    this.stop();
    // Listening first: the port can arrive before the answer.
    const waiting = new AbortController();
    const port = this.deps.nextPort(PORT_TIMEOUT_MS, waiting.signal);
    port.catch(() => undefined);
    const opened = await this.deps.bridge.open().catch((error: unknown) => {
      console.error('Could not open the application sound', error);
      return { ok: false, reason: 'crashed' } as const;
    });
    if (!opened.ok) {
      waiting.abort();
      return opened;
    }
    try {
      this.current = await this.deps.track(await port);
      return { ok: true, track: this.current.track };
    } catch (error) {
      console.error('Could not play the application sound', error);
      this.stop();
      return { ok: false, reason: 'crashed' };
    }
  }

  stop(): void {
    const current = this.current;
    this.current = undefined;
    current?.stop();
    this.deps.bridge.close().catch((error: unknown) => {
      console.error('Could not stop the application sound', error);
    });
  }

  onStatus(listener: (status: AppAudioStatus) => void): () => void {
    return this.deps.bridge.onStatus(listener);
  }
}

// Sharing one application's sound (ADR 0027), the main process's side. The capture gate
// stays narrow: only the share picker, a window of the main process's own, arms a choice,
// with the handle of a window it listed; the app's window can then open that choice once,
// shortly after, and close it, and never name a window or a process. Opening starts the
// helper for that window and hands the window a port its sound arrives on; the sound
// stops when the share ends, the window goes or crashes, the app quits, or the helper
// fails (session.ts).

import type { AppAudioChunk, AppAudioOpened, AppAudioStatus } from '../../shared/app-audio';
import type { HelperRunPorts } from './helper-run';
import { AppAudioSession } from './session';

/** How long a choice made in the picker can be opened: the share publishes its video first. */
export const APP_CHOICE_TTL_MS = 30_000;

/** A window the person chose to share the sound of, in the picker. */
export interface AppAudioChoice {
  /** The window's handle, from the source id the picker listed (window-source.ts). */
  readonly window: string;
  readonly name: string;
}

/** The port a session's sound goes out on, to the app's window. */
export interface AppAudioChannel {
  post(chunk: AppAudioChunk): void;
  /** Once, when the window closes its end or goes away. */
  onClose(listener: () => void): void;
  close(): void;
}

export interface AppAudioServicePorts {
  /** Whether the helper can run here at all; `undefined` when it can. */
  unavailable(): 'unsupported' | 'oldWindows' | 'missing' | undefined;
  /** The helper, run for one window. */
  helper(window: string): HelperRunPorts;
  /** Opens a channel to the app's window, which receives the other end. */
  channel(): AppAudioChannel;
  /** Tells the app's window how the sound goes. */
  status(status: AppAudioStatus): void;
  now(): number;
  log(message: string): void;
}

export class AppAudioService {
  private armed: { choice: AppAudioChoice; at: number } | undefined;
  private current: { session: AppAudioSession; channel: AppAudioChannel } | undefined;

  constructor(private readonly ports: AppAudioServicePorts) {}

  /** The picker's choice; it replaces any earlier one. */
  arm(choice: AppAudioChoice): void {
    this.armed = { choice, at: this.ports.now() };
  }

  /** Forgets a choice not yet opened, as when the share it was for is cancelled. */
  disarm(): void {
    this.armed = undefined;
  }

  /** Starts the sound chosen last in the picker, once; stops any sound already going. */
  open(): AppAudioOpened {
    const armed = this.armed;
    this.armed = undefined;
    if (!armed || this.ports.now() - armed.at > APP_CHOICE_TTL_MS) {
      return { ok: false, reason: 'notChosen' };
    }
    const unavailable = this.ports.unavailable();
    if (unavailable) {
      return { ok: false, reason: unavailable === 'missing' ? 'missing' : 'unsupported' };
    }
    this.close();
    this.start(armed.choice);
    return { ok: true };
  }

  /** Stops the sound, if any. */
  close(): void {
    const current = this.current;
    this.current = undefined;
    current?.session.stop();
    current?.channel.close();
  }

  private start(choice: AppAudioChoice): void {
    const channel = this.ports.channel();
    const session = new AppAudioSession(
      this.ports.helper(choice.window),
      {
        status: (status) => {
          if (this.current?.session === session) {
            this.ports.status(status);
            if (status.state === 'failed') {
              this.close();
            }
          }
        },
        chunk: (chunk) => channel.post(chunk),
      },
      this.ports.log,
    );
    this.current = { session, channel };
    channel.onClose(() => {
      if (this.current?.session === session) {
        this.close();
      }
    });
  }
}

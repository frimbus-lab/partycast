// Quitting cleanly (ADR 0014): from the tray, the menu, an update or the system, the
// renderer first leaves voice, stopping capture and disconnecting from LiveKit, so the
// others see the person leave at once instead of after a timeout. Waits at most
// `LEAVE_TIMEOUT_MS`: a hung renderer never keeps the app from quitting.

import type { Timers } from './updates/launch';

export const LEAVE_TIMEOUT_MS = 3_000;

export interface QuitPorts {
  /** Asks the renderer to leave voice; resolves once it has. */
  readonly leaveVoice: () => Promise<void>;
  readonly timers: Timers;
  readonly timeoutMs?: number;
}

type QuitState = 'running' | 'leaving' | 'ready';

export class QuitCoordinator {
  private state: QuitState = 'running';
  private leaving: Promise<void> | undefined;
  /** Electron's quit is under way: nothing can call it off any more. */
  private underway = false;

  constructor(private readonly ports: QuitPorts) {}

  /** The app is on its way out, so closing the window must not just hide it. */
  get quitting(): boolean {
    return this.state !== 'running';
  }

  /**
   * For `before-quit`: lets the quit go ahead once voice is left; until then prevents it
   * and quits again afterwards.
   */
  beforeQuit(prevent: () => void, quit: () => void): void {
    if (this.state === 'ready') {
      this.underway = true;
      return;
    }
    prevent();
    if (this.state === 'running') {
      void this.prepare().then(quit);
    }
  }

  /**
   * The quit did not happen after all (an update failed to install, a logoff was called
   * off): the app runs on, and closing the window may hide it again. The next quit leaves
   * voice again. Once Electron's own quit is under way, it is too late, and this does
   * nothing.
   */
  resume(): void {
    if (this.underway) {
      return;
    }
    this.state = 'running';
    this.leaving = undefined;
  }

  /** Leaves voice, at most once and for at most the timeout; never rejects. */
  prepare(): Promise<void> {
    this.state = this.state === 'ready' ? 'ready' : 'leaving';
    this.leaving ??= this.leave();
    return this.leaving;
  }

  private async leave(): Promise<void> {
    const { timers, timeoutMs = LEAVE_TIMEOUT_MS } = this.ports;
    let timer: unknown;
    const timeout = new Promise<void>((resolve) => {
      timer = timers.setTimeout(() => {
        console.warn('The window did not leave voice in time; quitting anyway');
        resolve();
      }, timeoutMs);
    });
    const left = this.ports.leaveVoice().catch((error: unknown) => {
      console.warn('Could not leave voice before quitting', error);
    });
    await Promise.race([left, timeout]);
    timers.clearTimeout(timer);
    this.state = 'ready';
  }
}

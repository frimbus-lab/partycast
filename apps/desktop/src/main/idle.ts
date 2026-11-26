// Whether the person is at this device, for idle presence (docs/spec/realtime.md §4): idle
// after `IDLE_AFTER_SECONDS` without keyboard or mouse input, or at once when the screen
// locks or the system suspends. Pure apart from its ports, so a fake clock tests it;
// `power.ts` adapts Electron's `powerMonitor`.

import type { ClientStatus } from '@partycast/protocol';

/** Five minutes without input reads as away. */
export const IDLE_AFTER_SECONDS = 300;
/** While idle, how often to look for the person's return. */
export const RETURN_POLL_MS = 2_000;

/** What the system reports about the screen lock and sleep. */
export type PowerEvent = 'lock' | 'unlock' | 'suspend' | 'resume';

export interface IdleSource {
  /** Seconds since the last keyboard or mouse input anywhere on the system. */
  idleSeconds(): number;
  /** Calls `listener` with each lock, unlock, suspend and resume. */
  onPower(listener: (event: PowerEvent) => void): void;
}

export interface IdleTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export class IdleMonitor {
  private current: ClientStatus = 'online';
  /** Tracked apart: resuming from sleep with the screen still locked is still away. */
  private locked = false;
  private suspended = false;
  private timer: unknown;
  private running = false;

  constructor(
    private readonly source: IdleSource,
    private readonly timers: IdleTimers,
    private readonly onChange: (status: ClientStatus) => void,
  ) {
    source.onPower((event) => {
      if (event === 'lock' || event === 'unlock') {
        this.locked = event === 'lock';
      } else {
        this.suspended = event === 'suspend';
      }
      if (this.running) {
        this.check();
      }
    });
  }

  get status(): ClientStatus {
    return this.current;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.check();
  }

  stop(): void {
    this.running = false;
    this.clearTimer();
  }

  /**
   * Updates the status, then checks again exactly when the person would cross the
   * threshold, or soon while idle, to notice their return.
   */
  private check(): void {
    this.clearTimer();
    const idleSeconds = this.source.idleSeconds();
    const away = this.locked || this.suspended;
    const status: ClientStatus = away || idleSeconds >= IDLE_AFTER_SECONDS ? 'idle' : 'online';
    if (status !== this.current) {
      this.current = status;
      this.onChange(status);
    }
    const delay =
      status === 'idle' ? RETURN_POLL_MS : Math.max(1, IDLE_AFTER_SECONDS - idleSeconds) * 1000;
    this.timer = this.timers.setTimeout(() => this.check(), delay);
  }

  private clearTimer(): void {
    if (this.timer !== undefined) {
      this.timers.clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}

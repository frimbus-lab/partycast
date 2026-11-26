// Marks a channel read up to the newest message the reader has seen, at most once per
// interval: the first request goes at once, later ones within the interval wait and
// collapse into one for the newest id. The server keeps read state moving forward only.

import type { Clock, TimerHandle } from '../connection/ports';

/** The server allows bursts of marks, but one a second is plenty for a reader. */
export const MARK_READ_INTERVAL_MS = 1_000;

export class ReadMarker {
  private lastSentAt = Number.NEGATIVE_INFINITY;
  private sentId = 0;
  private waiting: number | undefined;
  private timer: TimerHandle | undefined;

  constructor(
    private readonly clock: Clock,
    private readonly send: (messageId: number) => void,
  ) {}

  /** Asks to mark read up to `messageId`. */
  mark(messageId: number): void {
    if (messageId <= this.sentId || messageId <= (this.waiting ?? 0)) {
      return;
    }
    const wait = this.lastSentAt + MARK_READ_INTERVAL_MS - this.clock.now();
    if (wait <= 0) {
      this.flush(messageId);
      return;
    }
    this.waiting = messageId;
    this.timer ??= this.clock.setTimeout(() => {
      this.timer = undefined;
      if (this.waiting !== undefined) {
        this.flush(this.waiting);
      }
    }, wait);
  }

  /** Stops waiting: a mark still waiting is sent now, so leaving a channel loses nothing. */
  stop(): void {
    if (this.timer !== undefined) {
      this.clock.clearTimeout(this.timer);
    }
    this.timer = undefined;
    if (this.waiting !== undefined) {
      this.flush(this.waiting);
    }
  }

  private flush(messageId: number): void {
    this.waiting = undefined;
    this.sentId = messageId;
    this.lastSentAt = this.clock.now();
    this.send(messageId);
  }
}

// Whether a running blur is alive and keeping up (ADR 0037), from the heartbeat its worker
// sends every second: a heartbeat missing for `STALL_MS` is a blur that stopped working,
// and a mean time per frame above the frame interval, held for `SLOW_BEATS` heartbeats,
// is a blur the member should hear is slowing their camera. Time is the session's clock.

import type { Clock, TimerHandle } from '../../connection/ports';
import { BLUR_FRAME_RATE, type BlurWatch } from './blur';

/** What the worker did since its last heartbeat. */
export interface BlurBeat {
  /** Frames it blurred and sent. */
  readonly frames: number;
  /** Milliseconds it spent segmenting and compositing them. */
  readonly busyMs: number;
}

/** Without a heartbeat for this long, the worker is taken for crashed or hung. */
export const STALL_MS = 5_000;
/** Heartbeats in a row that must be slow before the note shows, and quick before it goes. */
export const SLOW_BEATS = 5;
export const CLEAR_BEATS = 5;
/** Slower than this per frame, the blur cannot keep up with the camera's frame rate. */
export const FRAME_BUDGET_MS = 1000 / BLUR_FRAME_RATE;

/** Whether a heartbeat shows a blur slower than the camera; one with no frames does not. */
export const isSlow = ({ frames, busyMs }: BlurBeat): boolean =>
  frames > 0 && busyMs / frames > FRAME_BUDGET_MS;

export class BlurHealth {
  private timer: TimerHandle | undefined;
  private slow = false;
  /** Heartbeats in a row that disagree with `slow`. */
  private run = 0;
  private over = false;

  constructor(
    private readonly clock: Clock,
    private readonly watch: BlurWatch,
  ) {}

  /** Starts waiting for heartbeats, once blur is running. */
  start(): void {
    if (!this.over) {
      this.arm();
    }
  }

  beat(beat: BlurBeat): void {
    if (this.over) {
      return;
    }
    this.arm();
    if (isSlow(beat) === this.slow) {
      this.run = 0;
      return;
    }
    this.run += 1;
    if (this.run >= (this.slow ? CLEAR_BEATS : SLOW_BEATS)) {
      this.slow = !this.slow;
      this.run = 0;
      this.watch.slow(this.slow);
    }
  }

  /** Blur stopped working: says so once, and says nothing more. */
  fail(): void {
    if (!this.over) {
      this.stop();
      this.watch.failed();
    }
  }

  /** Stops watching, without a word: blur was stopped on purpose. */
  stop(): void {
    this.over = true;
    if (this.timer !== undefined) {
      this.clock.clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private arm(): void {
    if (this.timer !== undefined) {
      this.clock.clearTimeout(this.timer);
    }
    this.timer = this.clock.setTimeout(() => this.fail(), STALL_MS);
  }
}

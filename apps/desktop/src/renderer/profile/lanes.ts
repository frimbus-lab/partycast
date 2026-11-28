// One lane per server for its profile (profiles.md §4): what is sent to a server, by the
// sync or from its profile dialog, runs one piece at a time, in order, so the last write
// is the one the server keeps. A lane that a server asked to wait waits out a backoff
// that doubles each time.

import type { Clock, TimerHandle } from '../connection/ports';

const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 60_000;

export interface Lane {
  /** The sync is going through the lane's server. */
  running: boolean;
  /** Something changed while it was: look again after it. */
  again: boolean;
  /** The change last tried, so a refused one is not sent in a loop. */
  tried: string | undefined;
  retryMs: number;
  /** Set while the lane waits to retry. */
  timer: TimerHandle | undefined;
  /** The picture chosen when joining, waiting to be sent, and the tries so far. */
  chosen: Chosen | undefined;
  /** The last piece of work queued in the lane. */
  tail: Promise<unknown>;
}

export interface Chosen {
  readonly png: Uint8Array;
  tries: number;
  /** Lets a restart to update go ahead once the picture is no longer waiting. */
  readonly release: () => void;
}

export class Lanes {
  private readonly lanes = new Map<string, Lane>();

  constructor(
    private readonly clock: Pick<Clock, 'setTimeout' | 'clearTimeout'>,
    /** Called when a lane's wait is over. */
    private readonly wake: () => void,
  ) {}

  get(origin: string): Lane {
    let lane = this.lanes.get(origin);
    if (!lane) {
      lane = {
        running: false,
        again: false,
        tried: undefined,
        retryMs: FIRST_RETRY_MS,
        timer: undefined,
        chosen: undefined,
        tail: Promise.resolve(),
      };
      this.lanes.set(origin, lane);
    }
    return lane;
  }

  /** Runs `work` after every piece queued before it in the lane of `origin`. */
  serially<T>(origin: string, work: () => Promise<T>): Promise<T> {
    const lane = this.get(origin);
    const result = lane.tail.then(work);
    lane.tail = result.catch(() => undefined);
    return result;
  }

  /** Waits out the lane's backoff, which doubles each time, then wakes the sync. */
  retryLater(lane: Lane): void {
    if (lane.timer !== undefined) {
      return;
    }
    const wait = lane.retryMs;
    lane.retryMs = Math.min(wait * 2, MAX_RETRY_MS);
    lane.timer = this.clock.setTimeout(() => {
      lane.timer = undefined;
      lane.tried = undefined;
      this.wake();
    }, wait);
  }

  /** The lane went through: its next wait starts short again. */
  succeeded(lane: Lane): void {
    lane.tried = undefined;
    lane.retryMs = FIRST_RETRY_MS;
  }

  /** The picture chosen when joining no longer waits to be sent, if it did. */
  drop(lane: Lane): void {
    lane.chosen?.release();
    lane.chosen = undefined;
  }

  forget(origin: string): void {
    const lane = this.lanes.get(origin);
    if (lane) {
      this.cancel(lane);
    }
    this.lanes.delete(origin);
  }

  cancelAll(): void {
    for (const lane of this.lanes.values()) {
      this.cancel(lane);
    }
  }

  private cancel(lane: Lane): void {
    this.drop(lane);
    if (lane.timer !== undefined) {
      this.clock.clearTimeout(lane.timer);
      lane.timer = undefined;
    }
  }
}

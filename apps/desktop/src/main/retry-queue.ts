// Work waiting for servers: a list its owner keeps in a private file, each entry
// delivered when it is due and retried with backoff until its server takes it or refuses
// it for good. One entry is delivered at a time, in order. Time is a port, so tests move
// it.

import type { Timers } from './updates/timers';

/** The first retry waits this long; each failure doubles it, up to `MAX_DELAY_MS`. */
export const FIRST_DELAY_MS = 30_000;
export const MAX_DELAY_MS = 60 * 60_000;

/** What one delivery achieved: processed (or moot), worth another try, or never possible. */
export type Delivery = 'done' | 'retry' | 'drop';

export interface QueueClock extends Timers {
  /** Milliseconds since the epoch. */
  now(): number;
}

/** What the queue keeps in every entry, beside the work itself. */
export interface Retried {
  /** Failed deliveries so far. */
  readonly attempts: number;
  /** Milliseconds since the epoch: when to try again. */
  readonly nextAt: number;
}

export interface RetryQueueOptions<T extends Retried> {
  /** What the queue is, for the log: "Revocation queue". */
  readonly name: string;
  /** What was stored. */
  readonly entries: readonly T[];
  /** Stores the entries; they become current once it has. */
  readonly write: (entries: readonly T[]) => Promise<void>;
  /** Whether two entries are the same work, so that a new one replaces the other. */
  readonly same: (a: T, b: T) => boolean;
  readonly clock: QueueClock;
  /** Delivers one entry. Answering with an entry retries that one in its place. */
  readonly deliver: (entry: T) => Promise<Delivery | T>;
  /** Hears each change to what is waiting. */
  readonly onChange: () => void;
  /** Cuts the entries to the queue's bounds before each write; `now` is in milliseconds. */
  readonly bound?: (entries: readonly T[], now: number) => readonly T[];
  /**
   * An entry replaced or removed while it was being delivered is left as it is now: the
   * outcome was for work no longer wanted. Without this the outcome settles whichever
   * entry is the same work, and a retry puts the entry back.
   */
  readonly newerWins?: true;
}

export class RetryQueue<T extends Retried> {
  private entries: readonly T[];
  private timer: unknown;
  private running = false;
  private stopped = true;

  constructor(private readonly options: RetryQueueOptions<T>) {
    this.entries = options.entries;
  }

  list(): readonly T[] {
    return this.entries;
  }

  /** Starts delivering what is due, now and as it falls due. */
  start(): void {
    this.stopped = false;
    this.schedule();
  }

  stop(): void {
    this.stopped = true;
    this.options.clock.clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Queues `entries`, each in place of the same work already waiting. */
  async put(entries: readonly T[]): Promise<void> {
    const { same } = this.options;
    const others = this.entries.filter((e) => !entries.some((entry) => same(e, entry)));
    await this.store([...others, ...entries]);
    this.schedule();
  }

  /** Forgets every entry that is `gone`, once stored. */
  async remove(gone: (entry: T) => boolean): Promise<void> {
    if (this.entries.some(gone)) {
      await this.store(this.entries.filter((e) => !gone(e)));
    }
  }

  /** Makes the `chosen` entries due now, not at their time; this is not stored. */
  hurry(chosen: (entry: T) => boolean): void {
    const now = this.options.clock.now();
    if (this.entries.some((e) => chosen(e) && e.nextAt > now)) {
      this.entries = this.entries.map((e) => (chosen(e) ? { ...e, nextAt: now } : e));
      this.schedule();
    }
  }

  private async store(entries: readonly T[]): Promise<void> {
    const kept = this.options.bound?.(entries, this.options.clock.now()) ?? entries;
    await this.options.write(kept);
    this.entries = kept;
    this.options.onChange();
  }

  /** One timer, for the earliest entry due; none while a round runs. */
  private schedule(): void {
    const { clock, name } = this.options;
    clock.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.stopped || this.running || this.entries.length === 0) {
      return;
    }
    const next = Math.min(...this.entries.map((e) => e.nextAt));
    const wait = Math.max(0, next - clock.now());
    this.timer = clock.setTimeout(() => {
      this.timer = undefined;
      this.round().catch((error: unknown) => console.error(`${name} failed`, error));
    }, wait);
  }

  /** Delivers every entry due, one at a time, then waits for the next. */
  private async round(): Promise<void> {
    this.running = true;
    try {
      const now = this.options.clock.now();
      for (const entry of this.entries.filter((e) => e.nextAt <= now)) {
        await this.attempt(entry);
      }
    } finally {
      this.running = false;
      this.schedule();
    }
  }

  private async attempt(entry: T): Promise<void> {
    const { clock, deliver, newerWins, same } = this.options;
    const outcome = await deliver(entry);
    if (newerWins && !this.entries.includes(entry)) {
      return;
    }
    const others = this.entries.filter((e) => !same(e, entry));
    if (outcome === 'done' || outcome === 'drop') {
      await this.store(others);
      return;
    }
    const again = outcome === 'retry' ? entry : outcome;
    const attempts = again.attempts + 1;
    await this.store([...others, { ...again, attempts, nextAt: clock.now() + delay(attempts) }]);
  }
}

/** The wait after `attempts` failures. */
export function delay(attempts: number): number {
  return Math.min(FIRST_DELAY_MS * 2 ** Math.max(0, attempts - 1), MAX_DELAY_MS);
}

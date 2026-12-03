// Revocations that could not be delivered (ADR 0031), kept in a private file and retried
// with backoff until every server has processed them. Time is a port, so tests move it.

import type { Timers } from '../updates/timers';
import type { DirectoryStorage } from './directory';
import {
  type PendingRevocation,
  parseQueue,
  serializeQueue,
  UnrecognizedQueueError,
} from './queue-file';

/** The first retry waits this long; each failure doubles it, up to `MAX_DELAY_MS`. */
export const FIRST_DELAY_MS = 30_000;
export const MAX_DELAY_MS = 60 * 60_000;

/** What one delivery achieved: processed (or moot), worth another try, or never possible. */
export type Delivery = 'done' | 'retry' | 'drop';

export interface QueueClock extends Timers {
  /** Milliseconds since the epoch. */
  now(): number;
}

export interface QueueOptions {
  readonly storage: DirectoryStorage;
  readonly clock: QueueClock;
  readonly deliver: (revocation: PendingRevocation) => Promise<Delivery>;
  /** Hears each change to what is pending. */
  readonly onChange: () => void;
}

/** A revocation as it enters the queue: not tried from the queue yet. */
export type NewRevocation = Omit<PendingRevocation, 'attempts' | 'nextAt'>;

export class RevocationQueue {
  private timer: unknown;
  private running = false;
  private stopped = false;

  private constructor(
    private pending: readonly PendingRevocation[],
    private readonly options: QueueOptions,
  ) {}

  /** Loads the queue; a damaged file is set aside, and its revocations are lost. */
  static async open(options: QueueOptions): Promise<RevocationQueue> {
    const text = await options.storage.read();
    let pending: PendingRevocation[] = [];
    try {
      pending = text === undefined ? [] : parseQueue(text);
    } catch (error) {
      if (!(error instanceof UnrecognizedQueueError)) {
        throw error;
      }
      console.warn(`${error.message}; setting it aside`);
      await options.storage.setAside();
    }
    return new RevocationQueue(pending, options);
  }

  list(): readonly PendingRevocation[] {
    return this.pending;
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

  /** Queues `revocation` after a failed first try, replacing one for the same key. */
  async add(revocation: NewRevocation): Promise<void> {
    const entry = { ...revocation, attempts: 1, nextAt: this.options.clock.now() + delay(1) };
    await this.store([...this.pending.filter((p) => !sameKey(p, entry)), entry]);
    this.schedule();
  }

  private async store(pending: readonly PendingRevocation[]): Promise<void> {
    await this.options.storage.write(serializeQueue(pending));
    this.pending = pending;
    this.options.onChange();
  }

  /** One timer, for the earliest revocation due; none while a round runs. */
  private schedule(): void {
    this.options.clock.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.stopped || this.running || this.pending.length === 0) {
      return;
    }
    const next = Math.min(...this.pending.map((p) => p.nextAt));
    const wait = Math.max(0, next - this.options.clock.now());
    this.timer = this.options.clock.setTimeout(() => {
      this.timer = undefined;
      this.round().catch((error: unknown) => console.error('Revocation queue failed', error));
    }, wait);
  }

  /** Delivers every revocation due, one at a time, then waits for the next. */
  private async round(): Promise<void> {
    this.running = true;
    try {
      const now = this.options.clock.now();
      for (const entry of this.pending.filter((p) => p.nextAt <= now)) {
        await this.attempt(entry);
      }
    } finally {
      this.running = false;
      this.schedule();
    }
  }

  private async attempt(entry: PendingRevocation): Promise<void> {
    const delivery = await this.options.deliver(entry);
    const others = this.pending.filter((p) => !sameKey(p, entry));
    if (delivery !== 'retry') {
      await this.store(others);
      return;
    }
    const attempts = entry.attempts + 1;
    const retried = { ...entry, attempts, nextAt: this.options.clock.now() + delay(attempts) };
    await this.store([...others, retried]);
  }
}

/** The wait after `attempts` failures. */
export function delay(attempts: number): number {
  return Math.min(FIRST_DELAY_MS * 2 ** Math.max(0, attempts - 1), MAX_DELAY_MS);
}

function sameKey(a: PendingRevocation, b: PendingRevocation): boolean {
  return a.origin === b.origin && a.keyId === b.keyId;
}

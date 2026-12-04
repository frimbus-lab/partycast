// Sibling messages waiting to be posted (ADR 0032), one entry per message and server,
// kept in a private file and posted with backoff until each server takes it. It is
// bounded: at most `MAX_POSTINGS` entries and `MAX_OUTBOX_TEXT` of sealed text, the
// oldest dropped first, and nothing older than `MAX_AGE_MS`. A full inbox is tried a few
// times, then given up; a recipient that is no longer a key there is given up at once.
// Time is a port, so tests move it.

import type { DirectoryStorage } from '../devices/directory';
import { delay, type QueueClock } from '../devices/queue';
import { type Posting, parseOutbox, serializeOutbox, UnrecognizedOutboxError } from './outbox-file';

export const MAX_POSTINGS = 500;
/** About 16 MiB of sealed text in all. */
export const MAX_OUTBOX_TEXT = 16 * 1024 * 1024;
/** As long as a server keeps a message: posting later could not help. */
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** A recipient's inbox found full this many times: the message is given up. */
export const MAX_FULL = 5;

/** What one post achieved: taken (or moot), worth another try, the inbox full, or never. */
export type PostOutcome = 'done' | 'retry' | 'full' | 'drop';

export interface OutboxOptions {
  readonly storage: DirectoryStorage;
  readonly clock: QueueClock;
  readonly post: (posting: Posting) => Promise<PostOutcome>;
  /** Hears each change to what is waiting. */
  readonly onChange: () => void;
}

export type NewPosting = Pick<Posting, 'id' | 'to' | 'origin' | 'fingerprint' | 'sealed'>;

export class Outbox {
  private timer: unknown;
  private running = false;
  private stopped = true;

  private constructor(
    private postings: readonly Posting[],
    private readonly options: OutboxOptions,
  ) {}

  /** Loads the outbox; a damaged file is set aside, and what it held is lost. */
  static async open(options: OutboxOptions): Promise<Outbox> {
    const text = await options.storage.read();
    let postings: Posting[] = [];
    try {
      postings = text === undefined ? [] : parseOutbox(text);
    } catch (error) {
      if (!(error instanceof UnrecognizedOutboxError)) {
        throw error;
      }
      console.warn(`${error.message}; setting it aside`);
      await options.storage.setAside();
    }
    return new Outbox(postings, options);
  }

  list(): readonly Posting[] {
    return this.postings;
  }

  start(): void {
    this.stopped = false;
    this.schedule();
  }

  stop(): void {
    this.stopped = true;
    this.options.clock.clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Queues `postings` to be posted at once, within the outbox's bounds. */
  async add(postings: readonly NewPosting[]): Promise<void> {
    const now = this.options.clock.now();
    const fresh = postings.map((p) => ({
      ...p,
      createdAt: now,
      attempts: 0,
      full: 0,
      nextAt: now,
    }));
    await this.store([...this.postings, ...fresh]);
    this.schedule();
  }

  /** Forgets every posting to `deviceId`, e.g. once it is revoked. */
  async forget(deviceId: string): Promise<void> {
    if (this.postings.some((p) => p.to === deviceId)) {
      await this.store(this.postings.filter((p) => p.to !== deviceId));
    }
  }

  /** Posts what is due now, e.g. after a server came back, rather than at its time. */
  nudge(origin: string): void {
    const now = this.options.clock.now();
    if (this.postings.some((p) => p.origin === origin && p.nextAt > now)) {
      this.postings = this.postings.map((p) => (p.origin === origin ? { ...p, nextAt: now } : p));
      this.schedule();
    }
  }

  private async store(postings: readonly Posting[]): Promise<void> {
    const kept = bounded(postings, this.options.clock.now());
    await this.options.storage.write(serializeOutbox(kept));
    this.postings = kept;
    this.options.onChange();
  }

  /** One timer, for the earliest posting due; none while a round runs. */
  private schedule(): void {
    this.options.clock.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.stopped || this.running || this.postings.length === 0) {
      return;
    }
    const next = Math.min(...this.postings.map((p) => p.nextAt));
    const wait = Math.max(0, next - this.options.clock.now());
    this.timer = this.options.clock.setTimeout(() => {
      this.timer = undefined;
      this.round().catch((error: unknown) => console.error('Sibling outbox failed', error));
    }, wait);
  }

  /** Posts every posting due, one at a time, then waits for the next. */
  private async round(): Promise<void> {
    this.running = true;
    try {
      const now = this.options.clock.now();
      for (const posting of this.postings.filter((p) => p.nextAt <= now)) {
        await this.attempt(posting);
      }
    } finally {
      this.running = false;
      this.schedule();
    }
  }

  private async attempt(posting: Posting): Promise<void> {
    const outcome = await this.options.post(posting).catch((error: unknown) => {
      console.error('Could not post a sibling message', error);
      return 'retry' as const;
    });
    const others = this.postings.filter((p) => !same(p, posting));
    const full = posting.full + (outcome === 'full' ? 1 : 0);
    if (outcome === 'done' || outcome === 'drop' || full >= MAX_FULL) {
      await this.store(others);
      return;
    }
    const attempts = posting.attempts + 1;
    const nextAt = this.options.clock.now() + delay(attempts);
    await this.store([...others, { ...posting, attempts, full, nextAt }]);
  }
}

function same(a: Posting, b: Posting): boolean {
  return a.id === b.id && a.to === b.to && a.origin === b.origin;
}

/** `postings` within the bounds: none too old, then the newest that fit. */
export function bounded(postings: readonly Posting[], now: number): Posting[] {
  const recent = postings.filter((p) => now - p.createdAt < MAX_AGE_MS);
  const kept: Posting[] = [];
  let text = 0;
  for (const posting of [...recent].reverse()) {
    text += posting.sealed.length;
    if (kept.length >= MAX_POSTINGS || text > MAX_OUTBOX_TEXT) {
      break;
    }
    kept.unshift(posting);
  }
  return kept;
}

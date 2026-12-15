// Sibling messages waiting to be posted (ADR 0032), one entry per message and server,
// kept in a private file and posted with backoff until each server takes it. It is
// bounded: at most `MAX_POSTINGS` entries and `MAX_OUTBOX_TEXT` of sealed text, the
// oldest dropped first, and nothing older than `MAX_AGE_MS`. A full inbox is tried a few
// times, then given up; a recipient that is no longer a key there is given up at once.
// Time is a port, so tests move it.

import { type DocumentStorage, openDocument } from '../document';
import { type QueueClock, RetryQueue } from '../retry-queue';
import { outboxFile, type Posting } from './outbox-file';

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
  readonly storage: DocumentStorage;
  readonly clock: QueueClock;
  readonly post: (posting: Posting) => Promise<PostOutcome>;
  /** Hears each change to what is waiting. */
  readonly onChange: () => void;
}

export type NewPosting = Pick<Posting, 'id' | 'to' | 'origin' | 'fingerprint' | 'sealed'>;

export class Outbox {
  private constructor(
    private readonly queue: RetryQueue<Posting>,
    private readonly clock: QueueClock,
  ) {}

  /** Loads the outbox; a damaged file is set aside, and what it held is lost. */
  static async open(options: OutboxOptions): Promise<Outbox> {
    const { clock, onChange } = options;
    const document = await openDocument(options.storage, outboxFile);
    const queue = new RetryQueue({
      name: 'Sibling outbox',
      entries: document.stored?.postings ?? [],
      write: (postings) => document.write({ postings }),
      same: (a, b) => a.id === b.id && a.to === b.to && a.origin === b.origin,
      clock,
      deliver: (posting) => deliver(posting, options.post),
      onChange,
      bound: bounded,
    });
    return new Outbox(queue, clock);
  }

  list(): readonly Posting[] {
    return this.queue.list();
  }

  start(): void {
    this.queue.start();
  }

  stop(): void {
    this.queue.stop();
  }

  /** Queues `postings` to be posted at once, within the outbox's bounds. */
  add(postings: readonly NewPosting[]): Promise<void> {
    const now = this.clock.now();
    return this.queue.put(
      postings.map((p) => ({ ...p, createdAt: now, attempts: 0, full: 0, nextAt: now })),
    );
  }

  /** Forgets every posting to `deviceId`, e.g. once it is revoked. */
  forget(deviceId: string): Promise<void> {
    return this.queue.remove((posting) => posting.to === deviceId);
  }

  /** Posts what is due now, e.g. after a server came back, rather than at its time. */
  nudge(origin: string): void {
    this.queue.hurry((posting) => posting.origin === origin);
  }
}

/** Posts `posting`: a failure is retried, and an inbox found full too often is given up. */
async function deliver(posting: Posting, post: OutboxOptions['post']) {
  const outcome = await post(posting).catch((error: unknown) => {
    console.error('Could not post a sibling message', error);
    return 'retry' as const;
  });
  if (outcome === 'done' || outcome === 'drop') {
    return outcome;
  }
  const full = posting.full + (outcome === 'full' ? 1 : 0);
  return full >= MAX_FULL ? ('drop' as const) : { ...posting, full };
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

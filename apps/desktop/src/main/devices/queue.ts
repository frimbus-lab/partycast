// Revocations that could not be delivered (ADR 0031), kept in a private file and retried
// with backoff until every server has processed them (`retry-queue.ts`).

import { type DocumentStorage, openDocument } from '../document';
import { type Delivery, delay, type QueueClock, RetryQueue } from '../retry-queue';
import { type PendingRevocation, revocationsFile } from './queue-file';

export interface QueueOptions {
  readonly storage: DocumentStorage;
  readonly clock: QueueClock;
  readonly deliver: (revocation: PendingRevocation) => Promise<Delivery>;
  /** Hears each change to what is pending. */
  readonly onChange: () => void;
}

/** A revocation as it enters the queue: not tried from the queue yet. */
export type NewRevocation = Omit<PendingRevocation, 'attempts' | 'nextAt'>;

export class RevocationQueue {
  private constructor(
    private readonly queue: RetryQueue<PendingRevocation>,
    private readonly clock: QueueClock,
  ) {}

  /** Loads the queue; a damaged file is set aside, and its revocations are lost. */
  static async open(options: QueueOptions): Promise<RevocationQueue> {
    const { storage, ...ports } = options;
    const document = await openDocument(storage, revocationsFile);
    const queue = new RetryQueue({
      ...ports,
      name: 'Revocation queue',
      entries: document.stored?.pending ?? [],
      write: (pending) => document.write({ pending }),
      same: (a, b) => a.origin === b.origin && a.keyId === b.keyId,
    });
    return new RevocationQueue(queue, options.clock);
  }

  list(): readonly PendingRevocation[] {
    return this.queue.list();
  }

  /** Starts delivering what is due, now and as it falls due. */
  start(): void {
    this.queue.start();
  }

  stop(): void {
    this.queue.stop();
  }

  /** Queues `revocation` after a failed first try, replacing one for the same key. */
  add(revocation: NewRevocation): Promise<void> {
    return this.queue.put([{ ...revocation, attempts: 1, nextAt: this.clock.now() + delay(1) }]);
  }
}

// What servers have not taken yet of the phrase (ADR 0033): commitments and snapshots for
// servers that did not answer, kept in a private file and retried with backoff
// (`retry-queue.ts`). A task for a server is replaced by a newer one of its kind. The file
// also keeps a digest of the last snapshot written.

import { type Document, type DocumentStorage, openDocument } from '../document';
import { type Delivery, delay, type QueueClock, RetryQueue } from '../retry-queue';
import { type PhraseTask, phraseQueueFile, type QueueContents } from './queue-file';

/** A task as it enters the queue: not tried from the queue yet. */
export type NewTask = PhraseTask extends infer T
  ? T extends PhraseTask
    ? Omit<T, 'attempts' | 'nextAt'>
    : never
  : never;

export interface PhraseQueueOptions {
  readonly storage: DocumentStorage;
  readonly clock: QueueClock;
  readonly deliver: (task: PhraseTask) => Promise<Delivery>;
  readonly onChange: () => void;
}

export class PhraseQueue {
  private readonly queue: RetryQueue<PhraseTask>;
  private digest: string | null;

  private constructor(
    private readonly document: Document<QueueContents>,
    private readonly options: PhraseQueueOptions,
  ) {
    this.digest = document.stored?.snapshot ?? null;
    this.queue = new RetryQueue({
      ...options,
      name: 'Recovery queue',
      entries: document.stored?.tasks ?? [],
      write: (tasks) => document.write({ tasks, snapshot: this.digest }),
      same: (a, b) => a.kind === b.kind && a.origin === b.origin,
      // A newer task of its kind may replace one while it is delivered.
      newerWins: true,
    });
  }

  /** Loads the queue; a damaged file is set aside, and what it held is written again. */
  static async open(options: PhraseQueueOptions): Promise<PhraseQueue> {
    return new PhraseQueue(await openDocument(options.storage, phraseQueueFile), options);
  }

  list(): readonly PhraseTask[] {
    return this.queue.list();
  }

  /** The digest the snapshots were last written for. */
  get snapshot(): string | null {
    return this.digest;
  }

  async setSnapshot(digest: string | null): Promise<void> {
    await this.document.write({ tasks: this.queue.list(), snapshot: digest });
    this.digest = digest;
    this.options.onChange();
  }

  start(): void {
    this.queue.start();
  }

  stop(): void {
    this.queue.stop();
  }

  /** Queues `task` after a failed first try, replacing one of its kind for its server. */
  add(task: NewTask): Promise<void> {
    const nextAt = this.options.clock.now() + delay(1);
    return this.queue.put([{ ...task, attempts: 1, nextAt }]);
  }

  /** Forgets every task for `origin`, e.g. once the server is forgotten. */
  forget(origin: string): Promise<void> {
    return this.queue.remove((task) => task.origin === origin);
  }
}

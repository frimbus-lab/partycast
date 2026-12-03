// What servers have not taken yet of the phrase (ADR 0033): commitments and snapshots for
// servers that did not answer, kept in a private file and retried with backoff, as the
// revocation queue does (`devices/queue.ts`). A task for a server is replaced by a newer
// one of its kind. Time is a port, so tests move it.

import type { DirectoryStorage } from '../devices/directory';
import { type Delivery, delay, type QueueClock } from '../devices/queue';
import {
  type PhraseTask,
  parsePhraseQueue,
  type QueueContents,
  serializePhraseQueue,
  UnrecognizedPhraseQueueError,
} from './queue-file';

/** A task as it enters the queue: not tried from the queue yet. */
export type NewTask = PhraseTask extends infer T
  ? T extends PhraseTask
    ? Omit<T, 'attempts' | 'nextAt'>
    : never
  : never;

export interface PhraseQueueOptions {
  readonly storage: DirectoryStorage;
  readonly clock: QueueClock;
  readonly deliver: (task: PhraseTask) => Promise<Delivery>;
  readonly onChange: () => void;
}

export class PhraseQueue {
  private timer: unknown;
  private running = false;
  private stopped = true;

  private constructor(
    private contents: QueueContents,
    private readonly options: PhraseQueueOptions,
  ) {}

  /** Loads the queue; a damaged file is set aside, and what it held is written again. */
  static async open(options: PhraseQueueOptions): Promise<PhraseQueue> {
    const text = await options.storage.read();
    let contents: QueueContents = { tasks: [], snapshot: null };
    try {
      contents = text === undefined ? contents : parsePhraseQueue(text);
    } catch (error) {
      if (!(error instanceof UnrecognizedPhraseQueueError)) {
        throw error;
      }
      console.warn(`${error.message}; setting it aside`);
      await options.storage.setAside();
    }
    return new PhraseQueue(contents, options);
  }

  list(): readonly PhraseTask[] {
    return this.contents.tasks;
  }

  /** The digest the snapshots were last written for. */
  get snapshot(): string | null {
    return this.contents.snapshot;
  }

  async setSnapshot(digest: string | null): Promise<void> {
    await this.store({ ...this.contents, snapshot: digest });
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

  /** Queues `task` after a failed first try, replacing one of its kind for its server. */
  async add(task: NewTask): Promise<void> {
    const entry = { ...task, attempts: 1, nextAt: this.options.clock.now() + delay(1) };
    const others = this.contents.tasks.filter((t) => !same(t, entry));
    await this.store({ ...this.contents, tasks: [...others, entry as PhraseTask] });
    this.schedule();
  }

  /** Forgets every task for `origin`, e.g. once the server is forgotten. */
  async forget(origin: string): Promise<void> {
    const tasks = this.contents.tasks.filter((t) => t.origin !== origin);
    if (tasks.length !== this.contents.tasks.length) {
      await this.store({ ...this.contents, tasks });
    }
  }

  private async store(contents: QueueContents): Promise<void> {
    await this.options.storage.write(serializePhraseQueue(contents));
    this.contents = contents;
    this.options.onChange();
  }

  private schedule(): void {
    this.options.clock.clearTimeout(this.timer);
    this.timer = undefined;
    const { tasks } = this.contents;
    if (this.stopped || this.running || tasks.length === 0) {
      return;
    }
    const wait = Math.max(0, Math.min(...tasks.map((t) => t.nextAt)) - this.options.clock.now());
    this.timer = this.options.clock.setTimeout(() => {
      this.timer = undefined;
      this.round().catch((error: unknown) => console.error('Recovery queue failed', error));
    }, wait);
  }

  private async round(): Promise<void> {
    this.running = true;
    try {
      const now = this.options.clock.now();
      for (const task of this.contents.tasks.filter((t) => t.nextAt <= now)) {
        await this.attempt(task);
      }
    } finally {
      this.running = false;
      this.schedule();
    }
  }

  private async attempt(task: PhraseTask): Promise<void> {
    const delivery = await this.options.deliver(task);
    // A newer task of its kind may have replaced it while it was delivered.
    const current = this.contents.tasks.find((t) => same(t, task));
    if (current !== task) {
      return;
    }
    const others = this.contents.tasks.filter((t) => t !== task);
    if (delivery !== 'retry') {
      await this.store({ ...this.contents, tasks: others });
      return;
    }
    const attempts = task.attempts + 1;
    const retried = { ...task, attempts, nextAt: this.options.clock.now() + delay(attempts) };
    await this.store({ ...this.contents, tasks: [...others, retried] });
  }
}

function same(a: Pick<PhraseTask, 'kind' | 'origin'>, b: Pick<PhraseTask, 'kind' | 'origin'>) {
  return a.kind === b.kind && a.origin === b.origin;
}

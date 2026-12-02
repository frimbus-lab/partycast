// Syntax highlighting off the main thread. Code comes from other members, and some
// grammars take cubic time on crafted input: `[](` repeated in a markdown block takes
// seconds at 4000 characters. So the grammars run in a worker (highlight-worker.ts), one
// block at a time, and a block not done within the deadline gets the worker terminated
// and replaced, and stays plain. The deadline starts once the worker has compiled the
// block's grammar (`started`): compiling costs the same for any code, and a worker that
// replaced a terminated one compiles every grammar again. Results are kept in a bounded cache, so a block that is
// remounted or scrolled back into view does not ask again.

import type { Clock, TimerHandle } from '../connection/ports';
import type { HighlightJob, HighlightTree, WorkerMessage } from './highlight-messages';

/**
 * How long one block may take in the worker once its grammar is compiled; real code takes
 * a few milliseconds.
 */
export const HIGHLIGHT_DEADLINE_MS = 100;
const CACHE_SIZE = 300;

/** A settled block: its token tree, or `null` when it shows plain. */
export type Highlight = HighlightTree | null;

/** A running worker, as the highlighter drives it. */
export interface WorkerHandle {
  post(job: HighlightJob): void;
  terminate(): void;
}

/** Starts a worker that reports its messages, and a failure to load or run, to `events`. */
export type SpawnWorker = (events: {
  message(message: WorkerMessage): void;
  error(): void;
}) => WorkerHandle;

export interface HighlighterOptions {
  readonly spawn: SpawnWorker;
  readonly clock: Pick<Clock, 'setTimeout' | 'clearTimeout'>;
  readonly cacheSize?: number;
}

interface Pending {
  readonly key: string;
  readonly job: HighlightJob;
  readonly result: PromiseWithResolvers<Highlight>;
}

export class Highlighter {
  private readonly cache = new Map<string, Highlight>();
  private readonly waiting = new Map<string, Pending>();
  private readonly queue: Pending[] = [];
  private current: Pending | undefined;
  private worker: WorkerHandle | undefined;
  private ready = false;
  /** The worker failed before it was ever ready, so it never will be. */
  private broken = false;
  private deadline: TimerHandle | undefined;
  private nextId = 1;

  constructor(private readonly options: HighlighterOptions) {}

  /** The settled result for this block, if there is one yet. */
  peek = (code: string, language: string): Highlight | undefined => {
    const key = keyOf(code, language);
    const known = this.cache.get(key);
    if (known !== undefined) {
      this.remember(key, known);
    }
    return known;
  };

  /** Colours `code` as `language`; `null` when it shows plain. Never rejects. */
  request = (code: string, language: string): Promise<Highlight> => {
    const known = this.peek(code, language);
    if (known !== undefined) {
      return Promise.resolve(known);
    }
    const key = keyOf(code, language);
    const pending = this.waiting.get(key) ?? this.enqueue(key, code, language);
    return pending.result.promise;
  };

  private enqueue(key: string, code: string, language: string): Pending {
    const pending = {
      key,
      job: { id: this.nextId++, code, language },
      result: Promise.withResolvers<Highlight>(),
    };
    this.waiting.set(key, pending);
    this.queue.push(pending);
    this.next();
    return pending;
  }

  private next(): void {
    if (this.current || this.queue.length === 0) {
      return;
    }
    if (this.broken) {
      for (const pending of this.queue.splice(0)) {
        this.settle(pending, null);
      }
      return;
    }
    this.current = this.queue.shift();
    this.worker ??= this.start();
    this.worker.post((this.current as Pending).job);
  }

  private start(): WorkerHandle {
    this.ready = false;
    const worker: WorkerHandle = this.options.spawn({
      message: (message) => this.worker === worker && this.received(message),
      error: () => this.worker === worker && this.failed(),
    });
    return worker;
  }

  private received(message: WorkerMessage): void {
    if (message.type === 'ready') {
      this.ready = true;
    } else if (message.id !== this.current?.job.id) {
      return;
    } else if (message.type === 'started') {
      this.startDeadline();
    } else {
      this.finish(message.tree ?? null);
    }
  }

  private startDeadline(): void {
    this.deadline = this.options.clock.setTimeout(() => {
      this.stopWorker();
      this.finish(null);
    }, HIGHLIGHT_DEADLINE_MS);
  }

  private failed(): void {
    this.broken = !this.ready;
    this.stopWorker();
    this.finish(null);
  }

  private stopWorker(): void {
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
  }

  /** Settles the current block, if any, and moves on to the next. */
  private finish(result: Highlight): void {
    if (this.deadline !== undefined) {
      this.options.clock.clearTimeout(this.deadline);
      this.deadline = undefined;
    }
    const pending = this.current;
    this.current = undefined;
    if (pending) {
      this.settle(pending, result);
    }
    this.next();
  }

  private settle(pending: Pending, result: Highlight): void {
    this.remember(pending.key, result);
    this.waiting.delete(pending.key);
    pending.result.resolve(result);
  }

  /** Stores `result` as the most recently used, dropping the least recently used. */
  private remember(key: string, result: Highlight): void {
    this.cache.delete(key);
    this.cache.set(key, result);
    const oldest = this.cache.keys().next().value;
    if (this.cache.size > (this.options.cacheSize ?? CACHE_SIZE) && oldest !== undefined) {
      this.cache.delete(oldest);
    }
  }
}

/** Language names match case-insensitively, and never contain a line feed. */
function keyOf(code: string, language: string): string {
  return `${language.toLowerCase()}\n${code}`;
}

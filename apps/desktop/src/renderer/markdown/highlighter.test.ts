import { describe, expect, it } from 'vitest';

import { FakeClock } from '../test-support/clock';
import { answer } from './highlight';
import type { HighlightJob, WorkerMessage } from './highlight-messages';
import { HIGHLIGHT_DEADLINE_MS, Highlighter, type SpawnWorker } from './highlighter';

/** A worker the test drives: it answers, hangs or fails only when told to. */
class FakeWorker {
  readonly jobs: HighlightJob[] = [];
  terminated = false;

  constructor(private readonly events: Parameters<SpawnWorker>[0]) {}

  ready(): void {
    this.events.message({ type: 'ready' });
  }

  /** Says the oldest job's grammar is compiled, as the real worker does before colouring. */
  start(): void {
    const job = this.jobs[0];
    if (job) {
      this.events.message({ type: 'started', id: job.id });
    }
  }

  /** Answers the oldest job not yet answered, as the real worker would. */
  answer(): void {
    const job = this.jobs.shift();
    if (job) {
      this.events.message(answer(job));
    }
  }

  send(message: WorkerMessage): void {
    this.events.message(message);
  }

  fail(): void {
    this.events.error();
  }
}

function setup(options: { cacheSize?: number } = {}) {
  const clock = new FakeClock();
  const workers: FakeWorker[] = [];
  const spawn: SpawnWorker = (events) => {
    const worker = new FakeWorker(events);
    workers.push(worker);
    return {
      post: (job) => worker.jobs.push(job),
      terminate: () => {
        worker.terminated = true;
      },
    };
  };
  const highlighter = new Highlighter({ spawn, clock, ...options });
  const worker = (index = workers.length - 1) => workers[index] as FakeWorker;
  return { clock, workers, worker, highlighter };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('Highlighter', () => {
  it('colours a block in the worker and remembers it', async () => {
    const { highlighter, worker, workers } = setup();
    expect(highlighter.peek('let x', 'JS')).toBeUndefined();
    const result = highlighter.request('let x', 'JS');
    worker().ready();
    worker().answer();
    expect(JSON.stringify(await result)).toContain('hljs-keyword');
    expect(highlighter.peek('let x', 'js')).toBe(await result);
    expect(await highlighter.request('let x', 'js')).toBe(await result);
    expect(workers).toHaveLength(1);
    expect(worker().jobs).toEqual([]);
  });

  it('asks once for a block requested twice, and one block at a time, in order', async () => {
    const { highlighter, worker } = setup();
    const first = highlighter.request('a', 'js');
    const again = highlighter.request('a', 'js');
    const second = highlighter.request('b', 'rust');
    worker().ready();
    expect(worker().jobs.map((job) => job.code)).toEqual(['a']);
    worker().answer();
    await flush();
    expect(worker().jobs.map((job) => job.code)).toEqual(['b']);
    worker().answer();
    expect(await first).toBe(await again);
    expect(await second).not.toBeNull();
  });

  it('remembers a language it does not know as plain', async () => {
    const { highlighter, worker } = setup();
    const result = highlighter.request('+[>]', 'brainfuck');
    worker().ready();
    worker().answer();
    expect(await result).toBeNull();
    expect(highlighter.peek('+[>]', 'brainfuck')).toBeNull();
  });

  it('gives up on a block past the deadline: plain, remembered, with a new worker', async () => {
    const { highlighter, worker, workers, clock } = setup();
    const slow = highlighter.request('[](', 'md');
    const next = highlighter.request('let x', 'js');
    // The deadline runs from when the block's grammar is compiled, not while the worker
    // loads or compiles it.
    clock.advance(HIGHLIGHT_DEADLINE_MS * 10);
    worker().ready();
    clock.advance(HIGHLIGHT_DEADLINE_MS * 10);
    expect(workers[0]?.terminated).toBe(false);
    worker().start();
    clock.advance(HIGHLIGHT_DEADLINE_MS - 1);
    expect(workers[0]?.terminated).toBe(false);
    clock.advance(1);
    expect(await slow).toBeNull();
    expect(workers[0]?.terminated).toBe(true);
    expect(highlighter.peek('[](', 'md')).toBeNull();
    expect(workers).toHaveLength(2);
    worker().ready();
    expect(worker().jobs.map((job) => job.code)).toEqual(['let x']);
    worker().answer();
    expect(await next).not.toBeNull();
    expect(clock.pending()).toEqual([]);
  });

  it('colours ordinary code after a terminated worker, however long its grammar compiles', async () => {
    const { highlighter, worker, workers, clock } = setup();
    const hostile = highlighter.request('[](', 'md');
    const ordinary = highlighter.request('const x = 1', 'ts');
    worker().ready();
    worker().start();
    clock.advance(HIGHLIGHT_DEADLINE_MS);
    expect(await hostile).toBeNull();
    // A fresh worker compiles TypeScript's grammar first, slowly on a busy machine.
    worker().ready();
    clock.advance(HIGHLIGHT_DEADLINE_MS * 5);
    worker().start();
    clock.advance(HIGHLIGHT_DEADLINE_MS - 1);
    worker().answer();
    expect(JSON.stringify(await ordinary)).toContain('hljs-keyword');
    expect(workers).toHaveLength(2);
  });

  it('ignores answers from a worker it terminated and answers that are not current', async () => {
    const { highlighter, worker, workers, clock } = setup();
    const slow = highlighter.request('a', 'js');
    worker().ready();
    worker().start();
    clock.advance(HIGHLIGHT_DEADLINE_MS);
    expect(await slow).toBeNull();
    const next = highlighter.request('b', 'js');
    workers[0]?.answer();
    worker().ready();
    worker().send({ type: 'started', id: -1 });
    clock.advance(HIGHLIGHT_DEADLINE_MS);
    expect(workers[1]?.terminated).toBe(false);
    worker().send({ type: 'done', id: -1, tree: undefined });
    expect(highlighter.peek('b', 'js')).toBeUndefined();
    worker().answer();
    expect(await next).not.toBeNull();
  });

  it('shows everything plain when the worker cannot start', async () => {
    const { highlighter, worker, workers } = setup();
    const first = highlighter.request('a', 'js');
    const second = highlighter.request('b', 'js');
    worker().fail();
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(await highlighter.request('c', 'js')).toBeNull();
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(true);
  });

  it('starts a new worker when one fails after starting', async () => {
    const { highlighter, worker, workers } = setup();
    const failed = highlighter.request('a', 'js');
    worker().ready();
    worker().fail();
    expect(await failed).toBeNull();
    workers[0]?.fail();
    const next = highlighter.request('b', 'js');
    expect(workers).toHaveLength(2);
    worker().ready();
    worker().answer();
    expect(await next).not.toBeNull();
  });

  it('keeps a bounded cache, dropping the block used longest ago', async () => {
    const { highlighter, worker } = setup({ cacheSize: 2 });
    const colour = async (code: string) => {
      const result = highlighter.request(code, 'js');
      worker().answer();
      await result;
    };
    const first = highlighter.request('a', 'js');
    worker().ready();
    worker().answer();
    await first;
    await colour('b');
    highlighter.peek('a', 'js');
    await colour('c');
    expect(highlighter.peek('a', 'js')).toBeDefined();
    expect(highlighter.peek('b', 'js')).toBeUndefined();
    expect(highlighter.peek('c', 'js')).toBeDefined();
  });
});

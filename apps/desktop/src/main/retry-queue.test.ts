// The queue the revocations, the phrase and the sibling outbox share: what is retried,
// when, and what an outcome does. Each of those keeps tests of its own rules only.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type Delivery,
  delay,
  FIRST_DELAY_MS,
  MAX_DELAY_MS,
  RetryQueue,
  type RetryQueueOptions,
} from './retry-queue';

const START = 1_700_000_000_000;

interface Job {
  readonly id: string;
  readonly note?: string;
  readonly attempts: number;
  readonly nextAt: number;
}

const job = (id: string, fields: Partial<Job> = {}): Job => ({
  id,
  attempts: 1,
  nextAt: START + FIRST_DELAY_MS,
  ...fields,
});

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  vi.useRealTimers();
});

function open(outcomes: (Delivery | Job)[], change: Partial<RetryQueueOptions<Job>> = {}) {
  const deliver = vi.fn((_: Job) => Promise.resolve(outcomes.shift() ?? 'retry'));
  const write = vi.fn((_: readonly Job[]) => Promise.resolve());
  const onChange = vi.fn();
  const queue = new RetryQueue<Job>({
    name: 'Job queue',
    entries: [],
    write,
    same: (a, b) => a.id === b.id,
    clock: { now: () => Date.now(), setTimeout, clearTimeout },
    deliver,
    onChange,
    ...change,
  });
  return { queue, deliver, write, onChange };
}

describe('the wait before a retry', () => {
  it('doubles after each failure, up to an hour', () => {
    expect(delay(1)).toBe(FIRST_DELAY_MS);
    expect(delay(2)).toBe(2 * FIRST_DELAY_MS);
    expect(delay(0)).toBe(FIRST_DELAY_MS);
    expect(delay(40)).toBe(MAX_DELAY_MS);
  });
});

describe('RetryQueue', () => {
  it('stores an entry, and retries it with backoff until it is delivered', async () => {
    const { queue, deliver, write, onChange } = open(['retry', 'done']);
    queue.start();
    await queue.put([job('a')]);
    expect(queue.list()).toEqual([job('a')]);
    expect(write).toHaveBeenLastCalledWith([job('a')]);
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS - 1);
    expect(deliver).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(deliver).toHaveBeenCalledTimes(1);
    const retried = job('a', { attempts: 2, nextAt: START + 3 * FIRST_DELAY_MS });
    expect(queue.list()).toEqual([retried]);
    expect(write).toHaveBeenLastCalledWith([retried]);
    await vi.advanceTimersByTimeAsync(2 * FIRST_DELAY_MS);
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(queue.list()).toEqual([]);
    expect(write).toHaveBeenLastCalledWith([]);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('drops an entry that can never be delivered', async () => {
    const { queue } = open(['drop']);
    queue.start();
    await queue.put([job('a')]);
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS);
    expect(queue.list()).toEqual([]);
  });

  it('delivers what was stored and is already due at once, in order, one at a time', async () => {
    const entries = [job('a', { nextAt: START - 1 }), job('b', { nextAt: START })];
    const { queue, deliver } = open(['done', 'done'], { entries });
    expect(queue.list()).toEqual(entries);
    queue.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(deliver.mock.calls).toEqual([[entries[0]], [entries[1]]]);
    expect(queue.list()).toEqual([]);
  });

  it('delivers nothing before it is started, nor once it is stopped', async () => {
    const { queue, deliver } = open([], { entries: [job('a', { nextAt: START })] });
    await queue.put([job('b', { nextAt: START })]);
    await vi.advanceTimersByTimeAsync(MAX_DELAY_MS);
    expect(deliver).not.toHaveBeenCalled();
    queue.start();
    queue.stop();
    await vi.advanceTimersByTimeAsync(MAX_DELAY_MS);
    expect(deliver).not.toHaveBeenCalled();
  });

  it('puts an entry in place of the same work, and keeps the others', async () => {
    const { queue } = open([], { entries: [job('a'), job('b')] });
    await queue.put([job('a', { note: 'newer' }), job('c')]);
    expect(queue.list()).toEqual([job('b'), job('a', { note: 'newer' }), job('c')]);
  });

  it('retries the entry a delivery answers with, in place of the one delivered', async () => {
    const { queue } = open([job('a', { note: 'changed' })]);
    queue.start();
    await queue.put([job('a')]);
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS);
    expect(queue.list()).toEqual([
      job('a', { note: 'changed', attempts: 2, nextAt: START + 3 * FIRST_DELAY_MS }),
    ]);
  });

  it('removes what is gone, storing only when something was', async () => {
    const { queue, write, onChange } = open([], { entries: [job('a'), job('b')] });
    await queue.remove((entry) => entry.id === 'c');
    expect(write).not.toHaveBeenCalled();
    await queue.remove((entry) => entry.id === 'a');
    expect(queue.list()).toEqual([job('b')]);
    expect(write).toHaveBeenCalledWith([job('b')]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('hurries the chosen entries without storing, and delivers them at once', async () => {
    const { queue, deliver, write } = open(['done']);
    queue.start();
    await queue.put([job('a'), job('b')]);
    write.mockClear();
    queue.hurry((entry) => entry.id === 'b');
    expect(queue.list()).toEqual([job('a'), job('b', { nextAt: START })]);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(deliver.mock.calls).toEqual([[job('b', { nextAt: START })]]);
    expect(queue.list()).toEqual([job('a')]);
  });

  it('keeps the entries as they were when a write fails', async () => {
    const { queue, write, onChange } = open([], { entries: [job('a')] });
    write.mockRejectedValueOnce(new Error('disk full'));
    await expect(queue.put([job('b')])).rejects.toThrow('disk full');
    expect(queue.list()).toEqual([job('a')]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps going after a round that could not be stored', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { queue, deliver, write } = open(['retry', 'done']);
    queue.start();
    await queue.put([job('a')]);
    write.mockRejectedValueOnce(new Error('disk full'));
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS);
    expect(error).toHaveBeenCalledWith('Job queue failed', expect.any(Error));
    expect(queue.list()).toEqual([job('a')]);
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS);
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(queue.list()).toEqual([]);
  });

  it('cuts the entries to its bounds before each write', async () => {
    const bound = vi.fn((entries: readonly Job[], _: number) => entries.slice(-2));
    const { queue, write } = open([], { bound });
    await queue.put([job('a'), job('b'), job('c')]);
    expect(bound).toHaveBeenCalledWith([job('a'), job('b'), job('c')], START);
    expect(write).toHaveBeenCalledWith([job('b'), job('c')]);
    expect(queue.list()).toEqual([job('b'), job('c')]);
  });
});

describe('an entry that changes while it is delivered', () => {
  /** A queue whose one delivery waits for `finish`, with `a` already being delivered. */
  async function delivering(change: Partial<RetryQueueOptions<Job>>) {
    let finish: (outcome: Delivery) => void = () => undefined;
    const deliver = () =>
      new Promise<Delivery>((resolve) => {
        finish = resolve;
      });
    const { queue } = open([], { deliver, ...change });
    queue.start();
    await queue.put([job('a')]);
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS);
    return { queue, finish: (outcome: Delivery) => finish(outcome) };
  }

  it('is settled by the outcome all the same, unless newer entries win', async () => {
    const { queue, finish } = await delivering({});
    await queue.put([job('a', { note: 'newer' })]);
    finish('done');
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.list()).toEqual([]);
  });

  it('comes back on a retry after it was removed, unless newer entries win', async () => {
    const { queue, finish } = await delivering({});
    await queue.remove(() => true);
    finish('retry');
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.list()).toMatchObject([{ id: 'a', attempts: 2 }]);
  });

  it('keeps the newer entry, whatever the outcome, when newer entries win', async () => {
    const { queue, finish } = await delivering({ newerWins: true });
    const newer = job('a', { note: 'newer', nextAt: START + 5 * FIRST_DELAY_MS });
    await queue.put([newer]);
    finish('done');
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.list()).toEqual([newer]);
  });

  it('stays removed, whatever the outcome, when newer entries win', async () => {
    const { queue, finish } = await delivering({ newerWins: true });
    await queue.remove(() => true);
    finish('retry');
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.list()).toEqual([]);
  });
});

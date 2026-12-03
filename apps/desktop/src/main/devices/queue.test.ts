import { fc, test } from '@fast-check/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fingerprintText, serverOrigin } from '../test-support/arbitraries';
import { MemoryFile } from '../test-support/devices';
import { type Delivery, delay, FIRST_DELAY_MS, MAX_DELAY_MS, RevocationQueue } from './queue';
import {
  type PendingRevocation,
  parseQueue,
  serializeQueue,
  UnrecognizedQueueError,
} from './queue-file';

const START = 1_700_000_000_000;

const pending: fc.Arbitrary<PendingRevocation> = fc.record({
  origin: serverOrigin,
  fingerprint: fingerprintText,
  name: fc.string(),
  keyId: fc.maxSafeNat(),
  label: fc.option(fc.string(), { nil: null }),
  deviceId: fc.constant(null),
  self: fc.boolean(),
  attempts: fc.nat(20),
  nextAt: fc.maxSafeNat(),
});

const [revocation] = fc.sample(pending, { numRuns: 1, seed: 7 }) as [PendingRevocation];
const { attempts: _, nextAt: __, ...fresh } = revocation;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  vi.useRealTimers();
});

function open(storage: MemoryFile, outcomes: Delivery[]) {
  const deliver = vi.fn(() => Promise.resolve(outcomes.shift() ?? 'retry'));
  const onChange = vi.fn();
  const clock = { now: () => Date.now(), setTimeout, clearTimeout };
  return {
    deliver,
    onChange,
    queue: RevocationQueue.open({ storage, clock, deliver, onChange }),
  };
}

describe('the revocation queue file', () => {
  test.prop([fc.array(pending, { maxLength: 4 })])('round-trips', (entries) => {
    expect(parseQueue(serializeQueue(entries))).toEqual(entries);
  });

  test.prop([
    pending,
    fc.constantFrom(
      { origin: 'http://a.example' },
      { origin: 7 },
      { fingerprint: 'pc1-short' },
      { fingerprint: 7 },
      { name: 7 },
      { label: 7 },
      { keyId: -1 },
      { attempts: 1.5 },
      { nextAt: '0' },
      { deviceId: 'short' },
      { deviceId: 7 },
      { self: 'yes' },
    ),
  ])('refuses an entry that breaks any rule', (entry, change) => {
    const text = JSON.stringify({ version: 1, pending: [{ ...entry, ...change }] });
    expect(() => parseQueue(text)).toThrow(UnrecognizedQueueError);
    expect(() => parseQueue(text)).toThrow('Unrecognized revocation queue');
  });

  test.prop([pending])('keeps only known fields', (entry) => {
    const text = JSON.stringify({ version: 1, pending: [{ ...entry, extra: true }] });
    expect(parseQueue(text)).toEqual([entry]);
  });

  it('names its error', () => {
    expect(() => parseQueue('{')).toThrow('The revocation queue is not JSON');
    expect(new UnrecognizedQueueError('x').name).toBe('UnrecognizedQueueError');
  });

  it.each([
    '{',
    '[]',
    '{"version":1,"pending":[null]}',
    '{"version":2,"pending":[]}',
    '{"version":1,"pending":[{}]}',
    '{"version":1,"pending":{}}',
  ])('refuses %s', (text) => {
    expect(() => parseQueue(text)).toThrow();
  });
});

describe('RevocationQueue', () => {
  it('waits longer after each failure, up to an hour', () => {
    expect(delay(1)).toBe(FIRST_DELAY_MS);
    expect(delay(2)).toBe(2 * FIRST_DELAY_MS);
    expect(delay(0)).toBe(FIRST_DELAY_MS);
    expect(delay(40)).toBe(MAX_DELAY_MS);
  });

  it('keeps a revocation and retries it with backoff until it is delivered', async () => {
    const storage = new MemoryFile();
    const { queue: opening, deliver, onChange } = open(storage, ['retry', 'done']);
    const queue = await opening;
    queue.start();
    await queue.add(fresh);
    expect(queue.list()).toEqual([{ ...fresh, attempts: 1, nextAt: START + FIRST_DELAY_MS }]);
    expect(parseQueue(storage.text ?? '')).toEqual(queue.list());
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS - 1);
    expect(deliver).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(queue.list()[0]?.attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(2 * FIRST_DELAY_MS);
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(queue.list()).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('drops a revocation that can never be delivered', async () => {
    const { queue: opening } = open(new MemoryFile(), ['drop']);
    const queue = await opening;
    queue.start();
    await queue.add(fresh);
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS);
    expect(queue.list()).toEqual([]);
  });

  it('resumes what was stored, delivering what is already due at once', async () => {
    const stored = { ...revocation, nextAt: START - 1 };
    const storage = new MemoryFile(serializeQueue([stored]));
    const { queue: opening, deliver } = open(storage, ['done']);
    const queue = await opening;
    expect(queue.list()).toEqual([stored]);
    queue.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(deliver).toHaveBeenCalledWith(stored);
    expect(queue.list()).toEqual([]);
  });

  it('replaces a revocation of the same key, and delivers nothing once stopped', async () => {
    const { queue: opening, deliver } = open(new MemoryFile(), []);
    const queue = await opening;
    queue.start();
    await queue.add(fresh);
    await queue.add({ ...fresh, name: 'Renamed' });
    expect(queue.list().map((p) => p.name)).toEqual(['Renamed']);
    queue.stop();
    await vi.advanceTimersByTimeAsync(MAX_DELAY_MS);
    expect(deliver).not.toHaveBeenCalled();
  });

  it('sets a damaged file aside and starts empty', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = new MemoryFile('{');
    const queue = await open(storage, []).queue;
    expect(queue.list()).toEqual([]);
    expect(storage.asides).toEqual(['{']);
  });

  it('lets a read error through', async () => {
    const storage = new MemoryFile();
    storage.read = () => Promise.reject(new Error('EACCES'));
    await expect(open(storage, []).queue).rejects.toThrow('EACCES');
  });

  it('keeps going after a round that could not be stored', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const storage = new MemoryFile();
    const { queue: opening, deliver } = open(storage, ['retry', 'done']);
    const queue = await opening;
    queue.start();
    await queue.add(fresh);
    storage.failWrites = true;
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS);
    expect(error).toHaveBeenCalled();
    storage.failWrites = false;
    await vi.advanceTimersByTimeAsync(FIRST_DELAY_MS);
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(queue.list()).toEqual([]);
  });
});

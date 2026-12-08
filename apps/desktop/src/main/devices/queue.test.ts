import { fc, test } from '@fast-check/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Delivery, FIRST_DELAY_MS, MAX_DELAY_MS } from '../retry-queue';
import { fingerprintText, serverOrigin } from '../test-support/arbitraries';
import { MemoryFile } from '../test-support/devices';
import { RevocationQueue } from './queue';
import { type PendingRevocation, revocationsFile } from './queue-file';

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
    const text = revocationsFile.serialize({ pending: entries });
    expect(revocationsFile.parse(text)).toEqual({ pending: entries });
    expect(revocationsFile.serialize(revocationsFile.parse(text))).toBe(text);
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
    expect(() => revocationsFile.parse(text)).toThrow('Unrecognized revocation queue file');
  });

  test.prop([pending])('keeps only known fields', (entry) => {
    const text = JSON.stringify({ version: 1, pending: [{ ...entry, extra: true }] });
    expect(revocationsFile.parse(text)).toEqual({ pending: [entry] });
  });

  it.each([
    '{"version":1}',
    '{"version":1,"pending":[null]}',
    '{"version":1,"pending":[{}]}',
    '{"version":1,"pending":{}}',
  ])('refuses %s', (text) => {
    expect(() => revocationsFile.parse(text)).toThrow();
  });
});

describe('RevocationQueue', () => {
  it('keeps a revocation and retries it with backoff until it is delivered', async () => {
    const storage = new MemoryFile();
    const { queue: opening, deliver, onChange } = open(storage, ['retry', 'done']);
    const queue = await opening;
    queue.start();
    await queue.add(fresh);
    expect(queue.list()).toEqual([{ ...fresh, attempts: 1, nextAt: START + FIRST_DELAY_MS }]);
    expect(revocationsFile.parse(storage.text ?? '')).toEqual({ pending: queue.list() });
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

  it('resumes what was stored', async () => {
    const stored = { ...revocation, nextAt: START - 1 };
    const storage = new MemoryFile(revocationsFile.serialize({ pending: [stored] }));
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
    await queue.add({ ...fresh, keyId: fresh.keyId === 0 ? 1 : 0 });
    expect(queue.list().map((p) => p.name)).toEqual(['Renamed', fresh.name]);
    queue.stop();
    await vi.advanceTimersByTimeAsync(MAX_DELAY_MS);
    expect(deliver).not.toHaveBeenCalled();
  });
});

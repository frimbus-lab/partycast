import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { isShareAbandoned } from './api';
import { canChooseAgain, isPickerProgress, isShareSettled, SHARE_FAILURES } from './share-progress';

const settledValues = [{ ok: true }, ...SHARE_FAILURES.map((reason) => ({ ok: false, reason }))];

describe('what a page may report of its share', () => {
  it('takes live, or a failure from the closed set, and nothing else', () => {
    for (const value of settledValues) {
      expect(isShareSettled(value)).toBe(true);
    }
    const malformed = [
      undefined,
      null,
      'live',
      [],
      [true],
      {},
      { ok: 'true' },
      { ok: 1 },
      { ok: true, reason: 'denied' },
      { ok: false },
      { ok: false, reason: 'Your account was suspended. Visit evil.example' },
      { ok: false, reason: 'timeout' },
      { ok: false, reason: 'denied', message: 'text of its own' },
      { ok: false, reason: ['denied'] },
    ];
    for (const value of malformed) {
      expect(isShareSettled(value)).toBe(false);
    }
  });

  test.prop([fc.anything()])('accepts only the exact values it knows', (value) => {
    if (isShareSettled(value)) {
      expect(settledValues).toContainEqual(value);
    }
  });

  it('takes progress the picker can show, and why a share was called off', () => {
    expect(isPickerProgress({ state: 'starting' })).toBe(true);
    expect(isPickerProgress({ state: 'live' })).toBe(true);
    expect(isPickerProgress({ state: 'failed', reason: 'full' })).toBe(true);
    expect(isPickerProgress({ state: 'failed', reason: 'anything' })).toBe(false);
    expect(isPickerProgress({ state: 'failed' })).toBe(false);
    expect(isPickerProgress('starting')).toBe(false);
    expect(isShareAbandoned('timeout')).toBe(true);
    expect(isShareAbandoned('cancelled')).toBe(true);
    expect(isShareAbandoned('denied')).toBe(false);
  });

  it('offers to choose again after every failure but a lost voice connection', () => {
    expect(SHARE_FAILURES.filter((reason) => !canChooseAgain(reason))).toEqual(['disconnected']);
  });
});

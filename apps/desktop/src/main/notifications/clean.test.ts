import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { isBidiControl, isControl } from '../../shared/characters';
import { TokenBucket } from './bucket';
import { cleanText } from './clean';

describe('cleaning notification text', () => {
  it('makes one line without controls or direction marks', () => {
    expect(cleanText(' a\r\nb c\u0085d‮e\u0007 ', 50)).toBe('a b c de');
    expect(cleanText('🎮🎮🎮', 2)).toBe('🎮…');
  });

  test.prop([fc.string({ unit: 'binary', maxLength: 80 }), fc.integer({ min: 1, max: 40 })])(
    'never keeps a control or bidirectional character, nor passes the limit',
    (text, max) => {
      const clean = cleanText(text, max);
      const characters = [...clean];
      expect(characters.length).toBeLessThanOrEqual(max);
      expect(characters.some((c) => isControl(c) || isBidiControl(c))).toBe(false);
    },
  );
});

describe('the token bucket', () => {
  it('allows a burst, then one per interval', () => {
    let now = 0;
    const bucket = new TokenBucket(2, 1000, () => now);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    now = 999;
    expect(bucket.take()).toBe(false);
    now = 1000;
    expect([bucket.take(), bucket.take()]).toEqual([true, false]);
    now = 10_000;
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
  });
});

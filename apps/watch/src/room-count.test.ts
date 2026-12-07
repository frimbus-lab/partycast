import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { watchingOf } from './room-count';

describe('the count in the watch room’s metadata', () => {
  test.prop([fc.integer({ min: 0, max: 50 })])('is read from the server’s shape', (count) => {
    expect(watchingOf(JSON.stringify({ v: 1, watching: count }))).toBe(count);
  });

  it.each([
    ['nothing yet', undefined],
    ['empty', ''],
    ['not JSON', '{"v":1,'],
    ['not an object', '3'],
    ['null', 'null'],
    ['another version', '{"v":2,"watching":3}'],
    ['no version', '{"watching":3}'],
    ['a count in words', '{"v":1,"watching":"3"}'],
    ['a fraction', '{"v":1,"watching":1.5}'],
    ['below zero', '{"v":1,"watching":-1}'],
    ['beyond any server', '{"v":1,"watching":10001}'],
  ])('is ignored when %s', (_case, metadata) => {
    expect(watchingOf(metadata)).toBeUndefined();
  });
});

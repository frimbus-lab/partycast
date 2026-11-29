import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { AudienceBook, decodeAudience, encodeAudience } from './audience';

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe('audience messages', () => {
  it('round-trip, without repeats', () => {
    expect(decodeAudience(encodeAudience({ type: 'sync-request' }))).toEqual({
      type: 'sync-request',
    });
    const state = encodeAudience({ type: 'watch-state', watching: ['2', '3', '2'] });
    expect(decodeAudience(state)).toEqual({ type: 'watch-state', watching: ['2', '3'] });
  });

  it.each([
    ['another version', { v: 2, type: 'sync-request' }],
    ['another type', { v: 1, type: 'hello' }],
    ['no list', { v: 1, type: 'watch-state' }],
    ['more than four', { v: 1, type: 'watch-state', watching: ['1', '2', '3', '4', '5'] }],
    ['not identities', { v: 1, type: 'watch-state', watching: [7] }],
    ['an empty identity', { v: 1, type: 'watch-state', watching: [''] }],
    ['a list', [1]],
    ['null', null],
    ['over a kibibyte', { v: 1, type: 'sync-request', padding: 'x'.repeat(1024) }],
  ])('ignores %s', (_, value) => {
    expect(decodeAudience(bytes(value))).toBeUndefined();
  });

  test.prop([fc.uint8Array({ maxLength: 64 })])('never throws on any bytes', (payload) => {
    expect(() => decodeAudience(payload)).not.toThrow();
  });
});

describe('the audience book', () => {
  it('counts the viewers whose latest state names the sharer, and forgets who leaves', () => {
    const book = new AudienceBook();
    book.record('3', ['1', '2']);
    book.record('4', ['2']);
    expect(book.watching('1')).toEqual(['3']);
    expect(book.watching('2')).toEqual(['3', '4']);
    book.record('3', ['2']);
    expect(book.watching('1')).toEqual([]);
    book.forget('4');
    expect(book.watching('2')).toEqual(['3']);
    book.clear();
    expect(book.watching('2')).toEqual([]);
  });
});

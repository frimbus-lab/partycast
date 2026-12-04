import { createHash } from 'node:crypto';

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { decodePhrase, encodePhrase, isPhraseWord, PhraseError } from './phrase';
import { bytes } from './test-support/arbitraries';
import { ENGLISH } from './wordlist';

const entropy = bytes(16);
/** Unicode White_Space, which separates words. */
const separator = fc.constantFrom(...'\t\n\v\f\r \u0085         　');
const separators = fc.array(separator, { minLength: 1, maxLength: 3 }).map((s) => s.join(''));

/** `phrase` with the last word's lowest bit, a checksum bit, flipped. */
function flipChecksumBit(phrase: string): string {
  const words = phrase.split(' ');
  const last = ENGLISH.indexOf(words.pop() ?? '');
  return [...words, ENGLISH[last ^ 1]].join(' ');
}

describe('the word list', () => {
  it('is the BIP-39 English list', () => {
    const digest = createHash('sha256')
      .update(`${ENGLISH.join('\n')}\n`)
      .digest('hex');
    expect(digest).toBe('2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda');
  });
});

describe('recovery phrases (identity §14.1)', () => {
  test.prop([entropy])('round-trip every entropy as 12 listed words', (bytes) => {
    const phrase = encodePhrase(bytes);
    expect(phrase.split(' ').every((word) => ENGLISH.includes(word))).toBe(true);
    expect(phrase.split(' ')).toHaveLength(12);
    expect(decodePhrase(phrase)).toEqual(bytes);
  });

  test.prop([entropy, separators, fc.integer({ min: 4, max: 8 })])(
    'accept four-letter prefixes, any ASCII case and any white space',
    (bytes, between, letters) => {
      const words = encodePhrase(bytes)
        .split(' ')
        .map((word) => word.slice(0, letters).toUpperCase());
      expect(decodePhrase(`${between}${words.join(between)}${between}`)).toEqual(bytes);
    },
  );

  test.prop([fc.nat(30).filter((n) => n !== 12)])('refuse any other number of words', (n) => {
    expect(() => decodePhrase(Array(n).fill('zoo').join(' '))).toThrow(
      new PhraseError('wrongCount'),
    );
  });

  test.prop([entropy])('refuse a wrong checksum', (bytes) => {
    const broken = flipChecksumBit(encodePhrase(bytes));
    expect(() => decodePhrase(broken)).toThrow(new PhraseError('badChecksum'));
  });

  test.prop([entropy, fc.nat(11), fc.string({ maxLength: 3 })])(
    'refuse a prefix of three letters or fewer that is no word',
    (bytes, at, short) => {
      fc.pre(!ENGLISH.includes(short.toLowerCase()) && !/\s/.test(short));
      const words = encodePhrase(bytes).split(' ');
      words[at] = short;
      fc.pre(short !== '');
      expect(() => decodePhrase(words.join(' '))).toThrow(new PhraseError('unknownWord'));
    },
  );

  test.prop([fc.constantFrom(...ENGLISH.filter((word) => word.length === 3))])(
    'read a three-letter word as itself, never as a longer word it begins',
    (word) => {
      const index = ENGLISH.indexOf(word);
      // The first word holds the top 11 bits of the entropy, whatever the checksum says.
      const expected = encodePhrase(
        Uint8Array.of(index >> 3, (index & 7) << 5, ...Array(14).fill(0)),
      );
      const typed = [word, ...expected.split(' ').slice(1)].join(' ');
      expect(decodePhrase(typed)[0]).toBe(index >> 3);
    },
  );

  it('reports why words are refused', () => {
    const error = new PhraseError('unknownWord');
    expect(error.reason).toBe('unknownWord');
    expect(error.name).toBe('PhraseError');
    expect(error.message).toBe('Not a recovery phrase: unknownWord');
  });

  it('refuses entropy of another length', () => {
    expect(() => encodePhrase(new Uint8Array(32))).toThrow(
      new RangeError('Recovery entropy must be exactly 16 bytes'),
    );
  });
});

describe('isPhraseWord', () => {
  it('names a list word, or the one word four letters or more begin', () => {
    expect(isPhraseWord('abandon')).toBe(true);
    expect(isPhraseWord('ABAN')).toBe(true);
    expect(isPhraseWord('aban')).toBe(true);
    expect(isPhraseWord('zoo')).toBe(true);
  });

  it('names nothing for a short prefix, a misspelling, spaces or an empty field', () => {
    expect(isPhraseWord('aba')).toBe(false);
    expect(isPhraseWord('abandonx')).toBe(false);
    expect(isPhraseWord('qqqq')).toBe(false);
    expect(isPhraseWord(' abandon')).toBe(false);
    expect(isPhraseWord('')).toBe(false);
  });
});

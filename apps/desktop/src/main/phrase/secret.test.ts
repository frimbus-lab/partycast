// The phrase's 128 bits never show in logs, JSON or inspection, and are overwritten once
// erased; typed words decode as the spec says, problems naming at most which word.

import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import { PhraseSecret } from './secret';
import { readWords } from './steps';

const WORDS = 'letter army path animal flash duck captain course merit good glove bus'.split(' ');

describe('PhraseSecret', () => {
  it('redacts itself everywhere it could be printed', () => {
    const secret = PhraseSecret.fromWords(WORDS);
    for (const shown of [
      JSON.stringify({ secret }),
      String(secret),
      inspect(secret),
      `${secret}`,
    ]) {
      expect(shown).toContain('redacted');
      expect(shown).not.toContain('letter');
    }
  });

  it('is overwritten and unusable once erased', () => {
    const secret = PhraseSecret.fromWords(WORDS);
    let bytes: Uint8Array | undefined;
    secret.use((entropy) => {
      bytes = entropy;
    });
    secret.erase();
    expect(bytes?.every((byte) => byte === 0)).toBe(true);
    expect(() => secret.words()).toThrow('erased');
    expect(secret.isErased).toBe(true);
  });

  it('makes 128 bits from the source it is given', () => {
    const secret = PhraseSecret.generate((size) => new Uint8Array(size).fill(0x80));
    expect(secret.words()).toEqual(PhraseSecret.fromWords(secret.words()).words());
  });
});

describe('readWords', () => {
  it('reads four letters a word, any ASCII case, with spaces around', () => {
    const short = WORDS.map((word) => ` ${word.slice(0, 4).toUpperCase()} `);
    const read = readWords(short);
    expect(read instanceof PhraseSecret && read.words()).toEqual(WORDS);
  });

  it('names missing and unknown words, and a wrong checksum, but nothing more', () => {
    expect(readWords(WORDS.slice(0, 10))).toEqual({ kind: 'unknownWords', words: [10, 11] });
    expect(readWords([...WORDS.slice(0, 11), 'xyzzy'])).toEqual({
      kind: 'unknownWords',
      words: [11],
    });
    expect(readWords(Array(12).fill('abandon'))).toEqual({ kind: 'badChecksum' });
  });
});

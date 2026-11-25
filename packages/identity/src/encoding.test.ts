import { fc, test } from '@fast-check/vitest';
import { describe, expect } from 'vitest';

import { base32Lower, base64url, decodeBase64url, isBase32Lower } from './encoding';
import { BASE32_ALPHABET, referenceBase32 } from './test-support/arbitraries';

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const anyBytes = fc.uint8Array({ maxLength: 96 });
/** Lengths whose encoding ends in a character with unused low bits. */
const partialBytes = anyBytes.filter((bytes) => bytes.length % 3 !== 0);

describe('b64u (identity spec §1)', () => {
  test.prop([anyBytes])('round-trips every byte string', (bytes) => {
    const text = base64url(bytes);
    expect(text).toMatch(/^[A-Za-z0-9_-]*$/);
    expect(text).toHaveLength(Math.ceil((bytes.length * 4) / 3));
    expect(decodeBase64url(text, bytes.length)).toEqual(bytes);
  });

  test.prop([fc.string(), fc.nat(64)])('only ever accepts canonical text', (text, length) => {
    const decoded = decodeBase64url(text, length);
    if (decoded) {
      expect(decoded).toHaveLength(length);
      expect(base64url(decoded)).toBe(text);
    }
  });

  test.prop([anyBytes, fc.integer({ min: -3, max: 3 }).filter((d) => d !== 0)])(
    'rejects a value of the wrong length',
    (bytes, delta) => {
      expect(decodeBase64url(base64url(bytes), bytes.length + delta)).toBeUndefined();
    },
  );

  test.prop([partialBytes, fc.constantFrom('=', '==')])('rejects padding', (bytes, padding) => {
    expect(decodeBase64url(`${base64url(bytes)}${padding}`, bytes.length)).toBeUndefined();
  });

  test.prop([partialBytes, fc.integer({ min: 1, max: 15 })])(
    'rejects non-canonical trailing bits',
    (bytes, flip) => {
      const text = base64url(bytes);
      const unused = bytes.length % 3 === 1 ? 0b1111 : 0b11;
      fc.pre((flip & unused) !== 0);
      const last = BASE64URL_ALPHABET.indexOf(text.at(-1) ?? '');
      const altered = `${text.slice(0, -1)}${BASE64URL_ALPHABET[last ^ (flip & unused)]}`;
      expect(decodeBase64url(altered, bytes.length)).toBeUndefined();
    },
  );

  test.prop([anyBytes.filter((b) => b.length > 0), fc.nat(), fc.constantFrom('+', '/', '.', ' ')])(
    'rejects characters outside the base64url alphabet',
    (bytes, at, character) => {
      const text = base64url(bytes);
      const index = at % text.length;
      const altered = `${text.slice(0, index)}${character}${text.slice(index + 1)}`;
      expect(decodeBase64url(altered, bytes.length)).toBeUndefined();
    },
  );
});

describe('b32l (identity spec §1)', () => {
  test.prop([anyBytes])('matches the RFC 4648 bit layout, lowercase and unpadded', (bytes) => {
    const text = base32Lower(bytes);
    expect(text).toBe(referenceBase32(bytes));
    expect(text).toHaveLength(Math.ceil((bytes.length * 8) / 5));
    expect(isBase32Lower(text)).toBe(true);
  });

  test.prop([fc.string({ unit: fc.constantFrom(...BASE32_ALPHABET) })])(
    'accepts any text in the lowercase alphabet',
    (text) => {
      expect(isBase32Lower(text)).toBe(true);
    },
  );

  test.prop([fc.string(), fc.string(), fc.string({ unit: 'binary', minLength: 1, maxLength: 1 })])(
    'rejects any character outside the lowercase alphabet',
    (before, after, character) => {
      fc.pre(!BASE32_ALPHABET.includes(character));
      expect(isBase32Lower(`${before}${character}${after}`)).toBe(false);
    },
  );
});

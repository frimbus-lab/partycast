import { fc, test } from '@fast-check/vitest';
import { describe, expect } from 'vitest';

import { crockford, decodeCrockford } from './crockford';
import { bytes } from './test-support/arbitraries';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

describe('c32 (identity §10)', () => {
  test.prop([fc.uint8Array({ maxLength: 20 })])('round-trips any bytes', (b) => {
    const text = crockford(b);
    expect(text).toMatch(/^[0-9A-HJKMNP-TV-Z]*$/);
    expect(text).toHaveLength(Math.ceil((b.length * 8) / 5));
    expect(decodeCrockford(text, b.length)).toEqual(b);
  });

  test.prop([bytes(5), fc.array(fc.constantFrom('-', ' '), { maxLength: 4 })])(
    'reads lowercase, I and L as 1, O as 0, and skips hyphens and spaces',
    (b, separators) => {
      const text = crockford(b);
      const typed = [...text]
        .map((c, i) => {
          const lower = c.toLowerCase();
          const look = c === '1' ? (i % 2 ? 'I' : 'l') : c === '0' ? (i % 2 ? 'O' : 'o') : lower;
          return `${separators[i] ?? ''}${look}`;
        })
        .join('');
      expect(decodeCrockford(typed, 5)).toEqual(b);
    },
  );

  test.prop([fc.string({ unit: fc.constantFrom(...ALPHABET), minLength: 2, maxLength: 4 })])(
    'refuses non-zero unused bits and other lengths',
    (text) => {
      // Two bytes need 4 symbols, the last carrying 4 unused bits.
      const zero = text.length === 4 && ALPHABET.indexOf(text.at(-1) ?? '') % 16 === 0;
      expect(decodeCrockford(text, 2) !== undefined).toBe(zero);
    },
  );

  test.prop([bytes(5), fc.constantFrom('U', '*', '_', 'ı', 'ſ')])(
    'refuses other symbols',
    (b, bad) => {
      expect(decodeCrockford(`${crockford(b).slice(0, 7)}${bad}`, 5)).toBeUndefined();
    },
  );
});

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { publicKeyBytes, publicKeyString, signingKeyFromSeed } from './keys';
import { hasCanonicalScalar, isValidPoint } from './point';
import { seed } from './test-support/arbitraries';
import { decodes, encodePoint, L, littleEndian, P, SMALL_ORDER_HEX } from './test-support/ed25519';

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const fromHex = (text: string) => new Uint8Array(Buffer.from(text, 'hex'));

describe('point validation (identity spec §1)', () => {
  test.prop([fc.bigInt({ min: 0n, max: P - 1n }), fc.boolean()])(
    'accepts exactly the on-curve points that are not of small order',
    (y, sign) => {
      const bytes = encodePoint(y, sign);
      const expected = decodes(y, sign) && !SMALL_ORDER_HEX.includes(hex(bytes));
      expect(isValidPoint(bytes)).toBe(expected);
    },
  );

  test.prop([seed])('accepts every key derived from a seed', (bytes) => {
    const raw = publicKeyBytes(publicKeyString(signingKeyFromSeed(bytes)));
    expect(raw && isValidPoint(raw)).toBe(true);
  });

  it.each(SMALL_ORDER_HEX)('rejects the small-order point %s', (encoding) => {
    expect(isValidPoint(fromHex(encoding))).toBe(false);
  });

  test.prop([fc.uint8Array({ maxLength: 64 }).filter((bytes) => bytes.length !== 32)])(
    'rejects encodings that are not 32 bytes',
    (bytes) => {
      expect(isValidPoint(bytes)).toBe(false);
    },
  );
});

describe('signature scalars (RFC 8032 §5.1.7)', () => {
  const signature = (s: bigint) => {
    const bytes = new Uint8Array(64);
    bytes.set(littleEndian(s), 32);
    return bytes;
  };

  test.prop([fc.bigInt({ min: 0n, max: L - 1n })])('accept S < L', (s) => {
    expect(hasCanonicalScalar(signature(s))).toBe(true);
  });

  test.prop([fc.bigInt({ min: L, max: 2n ** 256n - 1n })])('reject S ≥ L', (s) => {
    expect(hasCanonicalScalar(signature(s))).toBe(false);
  });

  it('draws the line exactly at L', () => {
    expect(hasCanonicalScalar(signature(L - 1n))).toBe(true);
    expect(hasCanonicalScalar(signature(L))).toBe(false);
  });

  test.prop([fc.uint8Array({ maxLength: 96 }).filter((bytes) => bytes.length !== 64)])(
    'reject signatures that are not 64 bytes',
    (bytes) => {
      expect(hasCanonicalScalar(bytes)).toBe(false);
    },
  );
});

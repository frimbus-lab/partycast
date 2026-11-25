import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { deriveMemberSeed } from './derive';
import { base64url } from './encoding';
import {
  fingerprint,
  isFingerprint,
  parsePublicKey,
  publicKeyBytes,
  publicKeyString,
  signingKeyFromSeed,
} from './keys';
import {
  BASE32_ALPHABET,
  fingerprintText,
  referenceBase32,
  seed,
} from './test-support/arbitraries';
import { encodePoint, P } from './test-support/ed25519';

const OTHER_KEYS: Record<string, () => KeyObject> = {
  rsa: () => generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey,
  x25519: () => generateKeyPairSync('x25519').privateKey,
  ed448: () => generateKeyPairSync('ed448').privateKey,
  'ec P-256': () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey,
};

/** Electron's BoringSSL cannot generate every key type (no Ed448), so those cases skip there. */
function generateIfSupported(generate: () => KeyObject): KeyObject | undefined {
  try {
    return generate();
  } catch {
    return undefined;
  }
}

const MALFORMED_KEY = new TypeError(
  'Public key must be `ed25519:` and a canonical, full-order point',
);
const publicKeyOf = (bytes: Uint8Array) => publicKeyString(signingKeyFromSeed(bytes));
const wrongLength = fc.uint8Array({ maxLength: 64 }).filter((bytes) => bytes.length !== 32);

describe('public keys (identity spec §1–2)', () => {
  test.prop([seed])('round-trips the wire form of every key', (bytes) => {
    const text = publicKeyOf(bytes);
    expect(text).toMatch(/^ed25519:[A-Za-z0-9_-]{43}$/);
    const { x } = parsePublicKey(text).export({ format: 'jwk' });
    expect(`ed25519:${x}`).toBe(text);
  });

  test.prop([seed, fc.constantFrom('', 'ed25519', 'Ed25519:', 'x25519:', 'ed25519::')])(
    'rejects any prefix but `ed25519:`',
    (bytes, prefix) => {
      const body = publicKeyOf(bytes).slice('ed25519:'.length);
      expect(() => parsePublicKey(`${prefix}${body}`)).toThrow(MALFORMED_KEY);
    },
  );

  test.prop([seed, fc.integer({ min: 1, max: 3 })])(
    'rejects a non-canonical base64url body',
    (bytes, flip) => {
      const text = publicKeyOf(bytes);
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
      const last = alphabet.indexOf(text.at(-1) ?? '');
      const altered = `${text.slice(0, -1)}${alphabet[last ^ flip]}`;
      expect(() => parsePublicKey(altered)).toThrow(MALFORMED_KEY);
    },
  );

  test.prop([fc.bigInt({ min: P, max: 2n ** 255n - 1n }), fc.boolean()])(
    'rejects non-canonical point encodings (y ≥ p)',
    (y, sign) => {
      const text = `ed25519:${base64url(encodePoint(y, sign))}`;
      expect(publicKeyBytes(text)).toBeUndefined();
      expect(() => fingerprint(text)).toThrow(
        new TypeError('Cannot fingerprint a malformed public key'),
      );
    },
  );

  test.prop([fc.bigInt({ min: 0n, max: P - 1n }), fc.boolean()])(
    'returns exactly the bytes it was given, or nothing, for any in-range y',
    (y, sign) => {
      const text = `ed25519:${base64url(encodePoint(y, sign))}`;
      const bytes = publicKeyBytes(text);
      if (bytes) {
        expect(bytes).toEqual(encodePoint(y, sign));
      }
    },
  );

  it('rejects x = 0 with the sign bit set (RFC 8032 §5.1.3)', () => {
    for (const y of [1n, P - 1n]) {
      expect(publicKeyBytes(`ed25519:${base64url(encodePoint(y, true))}`)).toBeUndefined();
    }
  });

  for (const [name, generate] of Object.entries(OTHER_KEYS)) {
    const key = generateIfSupported(generate);
    it.skipIf(key === undefined)(`rejects ${name} keys`, () => {
      expect(() => publicKeyString(key as KeyObject)).toThrow(
        new TypeError('Key is not an Ed25519 key'),
      );
    });
  }

  test.prop([wrongLength])('refuses seeds that are not 32 bytes', (bytes) => {
    expect(() => signingKeyFromSeed(bytes)).toThrow(
      new RangeError('An Ed25519 seed must be exactly 32 bytes'),
    );
  });
});

describe('fingerprints (identity spec §2)', () => {
  test.prop([seed])('are pc1- and b32l of the first 20 bytes of SHA-256', (bytes) => {
    const text = publicKeyOf(bytes);
    const raw = Buffer.from(text.slice('ed25519:'.length), 'base64url');
    const digest = createHash('sha256').update(raw).digest().subarray(0, 20);
    const expected = `pc1-${referenceBase32(digest)}`;
    expect(fingerprint(text)).toBe(expected);
    expect(expected).toHaveLength(36);
    expect(isFingerprint(expected)).toBe(true);
  });

  test.prop([fingerprintText])('accept any 32 lowercase base32 characters', (text) => {
    expect(isFingerprint(text)).toBe(true);
  });

  test.prop([fingerprintText, fc.nat(31)])(
    'reject uppercase instead of normalizing',
    (text, at) => {
      const index = 4 + at;
      const altered = `${text.slice(0, index)}${text.charAt(index).toUpperCase()}${text.slice(index + 1)}`;
      fc.pre(altered !== text);
      expect(isFingerprint(altered)).toBe(false);
    },
  );

  test.prop([
    fc
      .string({ unit: fc.constantFrom(...BASE32_ALPHABET), maxLength: 40 })
      .filter((b) => b.length !== 32),
  ])('reject a body of the wrong length', (body) => {
    expect(isFingerprint(`pc1-${body}`)).toBe(false);
  });

  test.prop([fingerprintText, fc.constantFrom('', 'PC1-', 'pc2-', 'pc1', 'pc1_', ' pc1-')])(
    'reject any prefix but pc1-',
    (text, prefix) => {
      expect(isFingerprint(`${prefix}${text.slice(4)}`)).toBe(false);
    },
  );

  test.prop([fingerprintText, fc.nat(31), fc.constantFrom('0', '1', '8', '9', '=', '-')])(
    'reject characters outside the base32 alphabet',
    (text, at, character) => {
      const index = 4 + at;
      expect(isFingerprint(`${text.slice(0, index)}${character}${text.slice(index + 1)}`)).toBe(
        false,
      );
    },
  );
});

describe('member key derivation (identity spec §5)', () => {
  test.prop([seed, fingerprintText])('is deterministic and 32 bytes long', (master, server) => {
    const derived = deriveMemberSeed(master, server);
    expect(derived).toHaveLength(32);
    expect(deriveMemberSeed(master, server)).toEqual(derived);
  });

  test.prop([seed, fingerprintText, fingerprintText])(
    'gives every server a different member key',
    (master, a, b) => {
      fc.pre(a !== b);
      expect(deriveMemberSeed(master, a)).not.toEqual(deriveMemberSeed(master, b));
    },
  );

  test.prop([seed, seed, fingerprintText])('gives every device a different key', (a, b, server) => {
    fc.pre(Buffer.compare(a, b) !== 0);
    expect(deriveMemberSeed(a, server)).not.toEqual(deriveMemberSeed(b, server));
  });

  test.prop([wrongLength, fingerprintText])(
    'refuses master seeds of the wrong length',
    (bad, fp) => {
      expect(() => deriveMemberSeed(bad, fp)).toThrow(
        new RangeError('A master seed must be exactly 32 bytes'),
      );
    },
  );

  test.prop([seed, fc.string()])('refuses anything but a fingerprint', (master, text) => {
    fc.pre(!isFingerprint(text));
    expect(() => deriveMemberSeed(master, text)).toThrow(
      new TypeError('Server fingerprint must be `pc1-` followed by 32 base32 characters'),
    );
  });
});

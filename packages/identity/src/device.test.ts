import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { agree, boxPublicKey, isBoxPublicKey } from './box-key';
import { deriveMemberSeed } from './derive';
import {
  deriveSiblingBoxKey,
  deriveSiblingSigningSeed,
  deviceId,
  isDeviceId,
  siblingPublicKeys,
} from './device';
import { base64url } from './encoding';
import { publicKeyString, signingKeyFromSeed } from './keys';
import { bytes, fingerprintText, seed } from './test-support/arbitraries';

describe('device keys (identity §11)', () => {
  test.prop([seed, fingerprintText])(
    'are distinct from each other and from member keys',
    (master, server) => {
      const keys = [
        deriveSiblingSigningSeed(master),
        deriveSiblingBoxKey(master),
        deriveMemberSeed(master, server),
      ];
      expect(new Set(keys.map(base64url)).size).toBe(3);
    },
  );

  test.prop([seed])('are summed up by their public halves and device id', (master) => {
    const keys = siblingPublicKeys(master);
    const signKey = publicKeyString(signingKeyFromSeed(deriveSiblingSigningSeed(master)));
    expect(keys).toEqual({
      signKey,
      boxKey: boxPublicKey(deriveSiblingBoxKey(master)),
      deviceId: deviceId(signKey),
    });
    expect(isDeviceId(keys.deviceId)).toBe(true);
    expect(isBoxPublicKey(keys.boxKey)).toBe(true);
  });

  test.prop([fc.string()])('accept only b64u of the right length as ids and box keys', (text) => {
    expect(isDeviceId(text)).toBe(/^[A-Za-z0-9_-]{21}[AQgw]$/.test(text));
    expect(isBoxPublicKey(text)).toBe(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(text));
  });

  test.prop([bytes(16), bytes(32)])('round-trip ids and box keys', (id, key) => {
    expect(isDeviceId(base64url(id))).toBe(true);
    expect(isBoxPublicKey(base64url(key))).toBe(true);
  });

  it('refuse malformed inputs', () => {
    expect(() => deriveSiblingSigningSeed(new Uint8Array(16))).toThrow(
      new RangeError('A master seed must be exactly 32 bytes'),
    );
    expect(() => deriveSiblingBoxKey(new Uint8Array(33))).toThrow(RangeError);
    expect(() => boxPublicKey(new Uint8Array(31))).toThrow(
      new RangeError('An X25519 private key must be exactly 32 bytes'),
    );
    expect(() => agree(new Uint8Array(32), 'short')).toThrow(
      new TypeError('An X25519 public key must be b64u of 32 bytes'),
    );
    expect(() => deviceId('ed25519:abc')).toThrow(
      new TypeError('A device id needs a well-formed sibling signing key'),
    );
  });
});

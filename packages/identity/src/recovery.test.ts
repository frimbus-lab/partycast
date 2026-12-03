import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { publicKeyString, signingKeyFromSeed } from './keys';
import { encodePhrase, PhraseError } from './phrase';
import {
  checkPhrase,
  deriveRecoveryBoxKey,
  deriveRecoverySeed,
  isRecoveryCommitment,
  recoverMessage,
  recoveryCommitment,
  recoveryPublicKeys,
  signRecover,
  verifyRecover,
} from './recovery';
import { authContext, bytes, fingerprintText, seed } from './test-support/arbitraries';

const entropy = bytes(16);
const memberKey = seed.map((s) => publicKeyString(signingKeyFromSeed(s)));
const decode = (message: Uint8Array) => new TextDecoder().decode(message);

describe('recovery keys (identity §14.2, §14.3)', () => {
  test.prop([entropy])('derive two different keys from one entropy', (e) => {
    const keys = recoveryPublicKeys(e);
    expect(keys.key).toBe(publicKeyString(signingKeyFromSeed(deriveRecoverySeed(e))));
    expect(deriveRecoverySeed(e)).not.toEqual(deriveRecoveryBoxKey(e));
    expect(keys.boxKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test.prop([fingerprintText, fingerprintText, memberKey])(
    'commit to a recovery key differently on each server',
    (a, b, key) => {
      const commitment = recoveryCommitment(a, key);
      expect(isRecoveryCommitment(commitment)).toBe(true);
      expect(commitment === recoveryCommitment(b, key)).toBe(a === b);
    },
  );

  it('refuse malformed inputs', () => {
    expect(() => deriveRecoverySeed(new Uint8Array(32))).toThrow(
      new RangeError('Recovery entropy must be exactly 16 bytes'),
    );
    expect(() => deriveRecoveryBoxKey(new Uint8Array(15))).toThrow(RangeError);
    const key = publicKeyString(signingKeyFromSeed(new Uint8Array(32)));
    expect(() => recoveryCommitment('pc1-short', key)).toThrow(
      new TypeError('A commitment needs a fingerprint and an ed25519 recovery key'),
    );
    expect(() => recoveryCommitment(`pc1-${'a'.repeat(32)}`, 'ed25519:abc')).toThrow(TypeError);
    expect(isRecoveryCommitment('-')).toBe(false);
  });
});

describe('recovering (identity §14.4)', () => {
  test.prop([entropy, authContext, memberKey, memberKey])(
    'binds the recovery signature to the new device key',
    (e, context, a, b) => {
      expect(decode(recoverMessage(context, a)).split('\n')).toEqual([
        'partycast-recover-v1',
        context.origin,
        context.server,
        context.serverNonce,
        context.clientNonce,
        String(context.issuedAt),
        a,
      ]);
      const signature = signRecover(e, context, a);
      const { key } = recoveryPublicKeys(e);
      expect(verifyRecover(key, context, a, signature)).toBe(true);
      expect(verifyRecover(key, context, b, signature)).toBe(a === b);
    },
  );

  it('refuses a malformed device key', () => {
    const context = fc.sample(authContext, 1)[0];
    expect(context && (() => recoverMessage(context, 'ed25519:abc'))).toThrow(
      new TypeError('The device key must be a well-formed ed25519 key'),
    );
  });
});

describe('checking a phrase (identity §14.5)', () => {
  test.prop([entropy, entropy])('compares the derived recovery key with the kept one', (a, b) => {
    const kept = recoveryPublicKeys(a).key;
    const same = Buffer.from(a).equals(Buffer.from(b));
    expect(checkPhrase(encodePhrase(b), kept)).toBe(same ? 'matches' : 'doesNotMatch');
  });

  test.prop([fc.string()])('cannot tell without a kept key, whatever was typed', (typed) => {
    expect(checkPhrase(typed, undefined)).toBe('noRecoveryKey');
  });

  it('reports words that are no phrase', () => {
    const kept = recoveryPublicKeys(new Uint8Array(16)).key;
    expect(() => checkPhrase('zoo', kept)).toThrow(new PhraseError('wrongCount'));
  });
});

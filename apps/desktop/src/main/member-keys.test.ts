import { fc, test } from '@fast-check/vitest';
import { parseProof, verifyMemberAuth, verifyStepUp } from '@partycast/identity';
import { describe, expect } from 'vitest';

import { memberPublicKey, proveStepUp, signMemberContext } from './member-keys';
import { authContext, fingerprintText, seed } from './test-support/arbitraries';

describe('member keys (identity spec §5)', () => {
  test.prop([seed, authContext])(
    'sign with the key derived for the context server',
    (masterSeed, context) => {
      const { key, signature } = signMemberContext(masterSeed, context);
      expect(key).toBe(memberPublicKey(masterSeed, context.server));
      expect(verifyMemberAuth(key, context, signature)).toBe(true);
    },
  );

  test.prop([seed, fingerprintText, fingerprintText])(
    'give each server a different key',
    (masterSeed, first, second) => {
      fc.pre(first !== second);
      expect(memberPublicKey(masterSeed, first)).not.toBe(memberPublicKey(masterSeed, second));
    },
  );

  test.prop([seed, authContext])('refuse a context that breaks the spec', (masterSeed, context) => {
    expect(() => signMemberContext(masterSeed, { ...context, server: 'pc1-short' })).toThrow(
      TypeError,
    );
    expect(() => signMemberContext(masterSeed, { ...context, origin: 'http://a.example' })).toThrow(
      TypeError,
    );
  });

  test.prop([seed, authContext, fc.maxSafeNat()])(
    'prove a step-up with the key derived for the context server',
    (masterSeed, context, keyId) => {
      const stepUp = { action: 'revokeDevice', keyId } as const;
      const proof = parseProof(proveStepUp(masterSeed, context, stepUp));
      expect(proof?.serverNonce).toBe(context.serverNonce);
      const key = memberPublicKey(masterSeed, context.server);
      expect(verifyStepUp(key, context, stepUp, proof?.signature ?? '')).toBe(true);
    },
  );
});

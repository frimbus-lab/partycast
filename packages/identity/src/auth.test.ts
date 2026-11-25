import { fc, test } from '@fast-check/vitest';
import { describe, expect } from 'vitest';

import {
  type AuthContext,
  memberAuthMessage,
  serverProofMessage,
  signMemberAuth,
  signServerProof,
  verifyMemberAuth,
  verifyServerProof,
} from './auth';
import { base64url, decodeBase64url } from './encoding';
import { publicKeyString, signingKeyFromSeed } from './keys';
import { authContext, fingerprintText, nonce, origin, seed } from './test-support/arbitraries';

const INVALID_CONTEXT = new TypeError('Invalid authentication context');
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const keyPair = seed.map((bytes) => {
  const privateKey = signingKeyFromSeed(bytes);
  return { privateKey, publicKey: publicKeyString(privateKey) };
});

/** Changes exactly one field of a context to a different, still well-formed value. */
const tampered = fc
  .tuple(
    authContext,
    fc.oneof(
      origin.map((value) => ({ origin: value })),
      fingerprintText.map((value) => ({ server: value })),
      nonce.map((value) => ({ serverNonce: value })),
      nonce.map((value) => ({ clientNonce: value })),
      fc.maxSafeNat().map((value) => ({ issuedAt: value })),
    ),
  )
  .map(([context, change]): [AuthContext, AuthContext] => [context, { ...context, ...change }])
  .filter(([before, after]) => JSON.stringify(before) !== JSON.stringify(after));

describe('authentication messages (identity spec §6)', () => {
  test.prop([authContext])('join the fields with single line feeds', (context) => {
    const { origin, server, serverNonce, clientNonce, issuedAt } = context;
    const fields = [origin, server, serverNonce, clientNonce, String(issuedAt)];
    expect(decode(memberAuthMessage(context)).split('\n')).toEqual([
      'partycast-auth-v1',
      ...fields,
    ]);
    expect(decode(serverProofMessage(context)).split('\n')).toEqual([
      'partycast-server-proof-v1',
      ...fields,
    ]);
  });

  test.prop([
    authContext,
    fc.oneof(
      fc.double().filter((n) => !Number.isSafeInteger(n) || n < 0),
      fc.integer({ max: -1 }),
      fc.constant(Number.MAX_SAFE_INTEGER + 1),
    ),
  ])('refuse issuedAt values that are not safe non-negative integers', (context, issuedAt) => {
    expect(() => memberAuthMessage({ ...context, issuedAt })).toThrow(
      new TypeError('issuedAt must be a non-negative integer of Unix seconds'),
    );
  });

  test.prop([
    authContext,
    fc.constantFrom('serverNonce', 'clientNonce'),
    fc.uint8Array({ maxLength: 40 }).filter((b) => b.length !== 32),
  ])('refuse nonces that are not 32 bytes', (context, field, bytes) => {
    expect(() => serverProofMessage({ ...context, [field]: base64url(bytes) })).toThrow(
      INVALID_CONTEXT,
    );
  });

  test.prop([authContext, fc.string()])(
    'refuse a malformed server fingerprint',
    (context, server) => {
      fc.pre(!/^pc1-[a-z2-7]{32}$/.test(server));
      expect(() => memberAuthMessage({ ...context, server })).toThrow(INVALID_CONTEXT);
    },
  );
});

describe('signatures (identity spec §6–7)', () => {
  test.prop([keyPair, authContext])(
    'verify for the key and context they were made with',
    (key, context) => {
      const signature = signMemberAuth(key.privateKey, context);
      expect(decodeBase64url(signature, 64)).toBeDefined();
      expect(verifyMemberAuth(key.publicKey, context, signature)).toBe(true);
      expect(
        verifyServerProof(key.publicKey, context, signServerProof(key.privateKey, context)),
      ).toBe(true);
    },
  );

  test.prop([keyPair, authContext])('never verify as the other kind of message', (key, context) => {
    const member = signMemberAuth(key.privateKey, context);
    const server = signServerProof(key.privateKey, context);
    expect(verifyServerProof(key.publicKey, context, member)).toBe(false);
    expect(verifyMemberAuth(key.publicKey, context, server)).toBe(false);
  });

  test.prop([keyPair, tampered])('reject any change to the context', (key, [context, changed]) => {
    expect(verifyMemberAuth(key.publicKey, changed, signMemberAuth(key.privateKey, context))).toBe(
      false,
    );
    expect(
      verifyServerProof(key.publicKey, changed, signServerProof(key.privateKey, context)),
    ).toBe(false);
  });

  test.prop([keyPair, authContext, fc.nat(511)])('reject any flipped bit', (key, context, bit) => {
    const bytes = decodeBase64url(signMemberAuth(key.privateKey, context), 64) ?? new Uint8Array();
    bytes[bit >> 3] = (bytes[bit >> 3] ?? 0) ^ (1 << (bit & 7));
    expect(verifyMemberAuth(key.publicKey, context, base64url(bytes))).toBe(false);
  });

  test.prop([keyPair, keyPair, authContext])('reject another key', (signer, other, context) => {
    fc.pre(signer.publicKey !== other.publicKey);
    expect(
      verifyMemberAuth(other.publicKey, context, signMemberAuth(signer.privateKey, context)),
    ).toBe(false);
  });

  test.prop([fc.string(), authContext, fc.string()])(
    'answer false, never throw, for malformed input',
    (publicKey, context, signature) => {
      expect(verifyMemberAuth(publicKey, context, signature)).toBe(false);
      expect(verifyServerProof(publicKey, context, signature)).toBe(false);
    },
  );

  test.prop([keyPair, authContext, fc.string()])(
    'answer false for a valid signature over a malformed context',
    (key, context, badOrigin) => {
      fc.pre(!/^https?:\/\//.test(badOrigin));
      const signature = signMemberAuth(key.privateKey, context);
      expect(verifyMemberAuth(key.publicKey, { ...context, origin: badOrigin }, signature)).toBe(
        false,
      );
    },
  );
});

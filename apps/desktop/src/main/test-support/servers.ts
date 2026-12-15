// Test doubles and arbitraries for the server registry and sign-in.

import { randomBytes } from 'node:crypto';

import { fc } from '@fast-check/vitest';
import { fingerprint, publicKeyString, signingKeyFromSeed } from '@partycast/identity';

import { signMemberContext } from '../member-keys';
import type { ServerEntry } from '../servers/registry';
import type { MemberSigner } from '../servers/sign-in';
import { seed, serverOrigin } from './arbitraries';

/** A server key pair: the private key for signing proofs, and its wire forms. */
export const serverKeys = seed.map((bytes) => {
  const privateKey = signingKeyFromSeed(bytes);
  const key = publicKeyString(privateKey);
  return { privateKey, key, fingerprint: fingerprint(key) };
});

export const serverEntry: fc.Arbitrary<ServerEntry> = fc
  .record({
    origin: serverOrigin,
    keys: serverKeys,
    name: fc.string(),
    addedAt: fc.maxSafeNat(),
    keyId: fc.option(fc.maxSafeNat(), { nil: undefined }),
    signedOut: fc.boolean(),
  })
  .map(({ origin, keys, name, addedAt, keyId, signedOut }) => ({
    origin,
    fingerprint: keys.fingerprint,
    key: keys.key,
    name,
    addedAt,
    ...(keyId === undefined ? {} : { keyId }),
    ...(signedOut ? { signedOut: true as const } : {}),
  }));

/** A new device: the real member-key signer over a random master seed. */
export function deviceSigner(): MemberSigner {
  const seed = randomBytes(32);
  return (context) => signMemberContext(seed, context);
}

/** Registries whose origins differ. */
export const serverEntries = fc.uniqueArray(serverEntry, {
  selector: (entry) => entry.origin,
  maxLength: 5,
});

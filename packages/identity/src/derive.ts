import { hkdfSync } from 'node:crypto';

import { isFingerprint } from './keys';

/** HKDF salt for member keys. Changing it changes every member identity. */
export const MEMBER_KEY_SALT = 'partycast/v1/member-key';

/**
 * Derives the 32-byte Ed25519 seed this device uses on one server:
 * `HKDF-SHA256(ikm = masterSeed, salt = MEMBER_KEY_SALT, info = fingerprint, L = 32)`.
 *
 * The fingerprint is the HKDF `info`, so no two servers ever see the same member key.
 */
export function deriveMemberSeed(masterSeed: Uint8Array, serverFingerprint: string): Uint8Array {
  if (masterSeed.length !== 32) {
    throw new RangeError('A master seed must be exactly 32 bytes');
  }
  if (!isFingerprint(serverFingerprint)) {
    throw new TypeError('Server fingerprint must be `pc1-` followed by 32 base32 characters');
  }
  return new Uint8Array(hkdfSync('sha256', masterSeed, MEMBER_KEY_SALT, serverFingerprint, 32));
}

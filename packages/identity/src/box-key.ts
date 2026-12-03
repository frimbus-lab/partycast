import { createPrivateKey, createPublicKey, hkdfSync } from 'node:crypto';

import { decodeBase64url } from './encoding';

const KEY_BYTES = 32;

/** DER prefix that wraps a raw 32-byte X25519 private key as PKCS #8 (RFC 8410). */
const PKCS8_X25519_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

/**
 * `HKDF(ikm, salt, "")` of identity §10, 32 bytes: the seed of a sibling or recovery key.
 * The caller owns the result and should erase it (`fill(0)`) once done.
 */
export function hkdfSeed(ikm: Uint8Array, salt: string): Uint8Array {
  return new Uint8Array(hkdfSync('sha256', ikm, salt, '', KEY_BYTES));
}

/** The X25519 public key (RFC 7748) of a 32-byte private key, as `b64u`. */
export function boxPublicKey(privateKey: Uint8Array): string {
  if (privateKey.length !== KEY_BYTES) {
    throw new RangeError('An X25519 private key must be exactly 32 bytes');
  }
  const der = Buffer.concat([PKCS8_X25519_PREFIX, privateKey]);
  const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  der.fill(0);
  const { x } = createPublicKey(key).export({ format: 'jwk' });
  return x as string;
}

/** True for the wire form of an X25519 public key: `b64u` of 32 bytes. */
export function isBoxPublicKey(text: string): boolean {
  return decodeBase64url(text, KEY_BYTES) !== undefined;
}

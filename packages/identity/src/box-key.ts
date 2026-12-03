import {
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  hkdfSync,
  type KeyObject,
} from 'node:crypto';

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

/** A Node.js X25519 private key for 32 raw bytes. */
function privateKeyObject(privateKey: Uint8Array): KeyObject {
  if (privateKey.length !== KEY_BYTES) {
    throw new RangeError('An X25519 private key must be exactly 32 bytes');
  }
  const der = Buffer.concat([PKCS8_X25519_PREFIX, privateKey]);
  const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  der.fill(0);
  return key;
}

/** The X25519 public key (RFC 7748) of a 32-byte private key, as `b64u`. */
export function boxPublicKey(privateKey: Uint8Array): string {
  const { x } = createPublicKey(privateKeyObject(privateKey)).export({ format: 'jwk' });
  return x as string;
}

/**
 * `X25519(privateKey, peer)`, throwing `RangeError` for an all-zero result, as a low-order
 * `peer` gives (RFC 7748 §6.1). The caller erases the result once done.
 */
export function agree(privateKey: Uint8Array, peer: string): Uint8Array {
  if (!isBoxPublicKey(peer)) {
    throw new TypeError('An X25519 public key must be b64u of 32 bytes');
  }
  const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: peer }, format: 'jwk' });
  let shared: Uint8Array;
  try {
    shared = new Uint8Array(diffieHellman({ privateKey: privateKeyObject(privateKey), publicKey }));
  } catch {
    // OpenSSL ("failed during derivation") and BoringSSL (INVALID_PEER_KEY) both refuse an
    // all-zero result themselves.
    shared = new Uint8Array(KEY_BYTES);
  }
  // Only a backend that returned an all-zero result would reach this with one.
  // Stryker disable next-line ConditionalExpression,MethodExpression,ArrowFunction,EqualityOperator,BlockStatement: equivalent under OpenSSL and BoringSSL
  if (shared.every((byte) => byte === 0)) {
    throw new RangeError('The X25519 shared secret is all zeros');
  }
  return shared;
}

/** True for the wire form of an X25519 public key: `b64u` of 32 bytes. */
export function isBoxPublicKey(text: string): boolean {
  return decodeBase64url(text, KEY_BYTES) !== undefined;
}

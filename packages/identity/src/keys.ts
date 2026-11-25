import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';

import { base32Lower, decodeBase64url, isBase32Lower } from './encoding';
import { isValidPoint } from './point';

const PUBLIC_KEY_PREFIX = 'ed25519:';
const FINGERPRINT_PREFIX = 'pc1-';
const FINGERPRINT_DIGEST_BYTES = 20;
const FINGERPRINT_BODY_CHARS = 32;
const SEED_BYTES = 32;

/** DER prefix that wraps a raw 32-byte Ed25519 seed as PKCS #8 (RFC 8410). */
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/** Turns a 32-byte seed into a Node.js Ed25519 private key. */
export function signingKeyFromSeed(seed: Uint8Array): KeyObject {
  if (seed.length !== SEED_BYTES) {
    throw new RangeError('An Ed25519 seed must be exactly 32 bytes');
  }
  const der = Buffer.concat([PKCS8_ED25519_PREFIX, seed]);
  return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

/** Wire form of the public half of `key`, an Ed25519 private key: `ed25519:<base64url>`. */
export function publicKeyString(key: KeyObject): string {
  // Other OKP and EC keys also have a JWK `x`; only an Ed25519 key is a member key.
  const { x } =
    key.asymmetricKeyType === 'ed25519' ? createPublicKey(key).export({ format: 'jwk' }) : {};
  if (typeof x !== 'string') {
    throw new TypeError('Key is not an Ed25519 key');
  }
  return `${PUBLIC_KEY_PREFIX}${x}`;
}

/**
 * Raw 32 public-key bytes, or `undefined` unless `text` is a well-formed wire key for
 * a canonical, full-order point.
 */
export function publicKeyBytes(text: string): Uint8Array | undefined {
  if (!text.startsWith(PUBLIC_KEY_PREFIX)) {
    return undefined;
  }
  const bytes = decodeBase64url(text.slice(PUBLIC_KEY_PREFIX.length), 32);
  return bytes && isValidPoint(bytes) ? bytes : undefined;
}

/** Parses a wire public key into a verification key. Throws on malformed input. */
export function parsePublicKey(text: string): KeyObject {
  if (!publicKeyBytes(text)) {
    throw new TypeError('Public key must be `ed25519:` and a canonical, full-order point');
  }
  // publicKeyBytes verified the body is canonical base64url, which is exactly JWK `x`.
  const x = text.slice(PUBLIC_KEY_PREFIX.length);
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
}

/** `pc1-` + lowercase base32 of the first 20 bytes of SHA-256(raw public key). */
export function fingerprint(publicKey: string): string {
  const raw = publicKeyBytes(publicKey);
  if (!raw) {
    throw new TypeError('Cannot fingerprint a malformed public key');
  }
  const digest = createHash('sha256').update(raw).digest();
  return `${FINGERPRINT_PREFIX}${base32Lower(digest.subarray(0, FINGERPRINT_DIGEST_BYTES))}`;
}

export function isFingerprint(text: string): boolean {
  // Stryker disable next-line StringLiteral: any fallback that is not 32 base32 characters is rejected alike
  const body = text.startsWith(FINGERPRINT_PREFIX) ? text.slice(FINGERPRINT_PREFIX.length) : '';
  return body.length === FINGERPRINT_BODY_CHARS && isBase32Lower(body);
}

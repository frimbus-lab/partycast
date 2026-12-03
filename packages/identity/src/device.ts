import { createHash } from 'node:crypto';

import { lines } from './auth';
import { boxPublicKey, hkdfSeed } from './box-key';
import { base64url, decodeBase64url } from './encoding';
import { publicKeyBytes, publicKeyString, signingKeyFromSeed } from './keys';

/** HKDF salt of the sibling signing key (identity §11). */
export const SIBLING_SIGN_SALT = 'partycast/v1/sibling-sign';
/** HKDF salt of the sibling box key (identity §11). */
export const SIBLING_BOX_SALT = 'partycast/v1/sibling-box';
const DEVICE_ID_BYTES = 16;

function checkMasterSeed(masterSeed: Uint8Array): void {
  if (masterSeed.length !== 32) {
    throw new RangeError('A master seed must be exactly 32 bytes');
  }
}

/**
 * The Ed25519 seed this device signs sibling messages with. The same on every server, so it
 * never reaches a server outside a sealed payload. The caller erases it once done.
 */
export function deriveSiblingSigningSeed(masterSeed: Uint8Array): Uint8Array {
  checkMasterSeed(masterSeed);
  return hkdfSeed(masterSeed, SIBLING_SIGN_SALT);
}

/** The X25519 private key other devices seal messages to. The caller erases it once done. */
export function deriveSiblingBoxKey(masterSeed: Uint8Array): Uint8Array {
  checkMasterSeed(masterSeed);
  return hkdfSeed(masterSeed, SIBLING_BOX_SALT);
}

/** `b64u(SHA-256(msg("partycast-device-id-v1", sibling signing public key))[0..16])`. */
export function deviceId(siblingSigningKey: string): string {
  if (!publicKeyBytes(siblingSigningKey)) {
    throw new TypeError('A device id needs a well-formed sibling signing key');
  }
  const digest = createHash('sha256').update(lines(['partycast-device-id-v1', siblingSigningKey]));
  return base64url(digest.digest().subarray(0, DEVICE_ID_BYTES));
}

export function isDeviceId(text: string): boolean {
  return decodeBase64url(text, DEVICE_ID_BYTES) !== undefined;
}

/** What a device tells its siblings about itself: its public sibling keys and device id. */
export interface SiblingPublicKeys {
  /** `ed25519:…` */
  readonly signKey: string;
  /** `b64u` of the X25519 public key. */
  readonly boxKey: string;
  readonly deviceId: string;
}

/** This device's public sibling keys; the private halves are erased before returning. */
export function siblingPublicKeys(masterSeed: Uint8Array): SiblingPublicKeys {
  const signSeed = deriveSiblingSigningSeed(masterSeed);
  const boxSeed = deriveSiblingBoxKey(masterSeed);
  const signKey = publicKeyString(signingKeyFromSeed(signSeed));
  const boxKey = boxPublicKey(boxSeed);
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  signSeed.fill(0);
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  boxSeed.fill(0);
  return { signKey, boxKey, deviceId: deviceId(signKey) };
}

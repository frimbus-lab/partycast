import { createHash, sign } from 'node:crypto';

import { type AuthContext, contextLines, lines, verifySignature } from './auth';
import { boxPublicKey, hkdfSeed } from './box-key';
import { base64url, decodeBase64url } from './encoding';
import { isFingerprint, publicKeyBytes, publicKeyString, signingKeyFromSeed } from './keys';
import { decodePhrase } from './phrase';

/** HKDF salt of the recovery key (identity §14.2). */
export const RECOVERY_SIGN_SALT = 'partycast/v1/recovery-sign';
/** HKDF salt of the recovery box key (identity §14.2). */
export const RECOVERY_BOX_SALT = 'partycast/v1/recovery-box';

function checkEntropy(entropy: Uint8Array): void {
  if (entropy.length !== 16) {
    throw new RangeError('Recovery entropy must be exactly 16 bytes');
  }
}

/** The Ed25519 seed of the recovery key. The caller erases it once done. */
export function deriveRecoverySeed(entropy: Uint8Array): Uint8Array {
  checkEntropy(entropy);
  return hkdfSeed(entropy, RECOVERY_SIGN_SALT);
}

/** The X25519 recovery box private key. The caller erases it once done. */
export function deriveRecoveryBoxKey(entropy: Uint8Array): Uint8Array {
  checkEntropy(entropy);
  return hkdfSeed(entropy, RECOVERY_BOX_SALT);
}

/** The two public keys a device keeps for the phrase. */
export interface RecoveryPublicKeys {
  /** The recovery key, `ed25519:…`. */
  readonly key: string;
  /** The recovery box key, `b64u` of the X25519 public key. */
  readonly boxKey: string;
}

/** The phrase's public keys; the private keys are erased before returning. */
export function recoveryPublicKeys(entropy: Uint8Array): RecoveryPublicKeys {
  const seed = deriveRecoverySeed(entropy);
  const boxSeed = deriveRecoveryBoxKey(entropy);
  const keys = { key: publicKeyString(signingKeyFromSeed(seed)), boxKey: boxPublicKey(boxSeed) };
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  seed.fill(0);
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  boxSeed.fill(0);
  return keys;
}

/** `b64u(SHA-256(msg("partycast-recovery-commitment-v1", fingerprint, recoveryKey)))`. */
export function recoveryCommitment(serverFingerprint: string, recoveryKey: string): string {
  if (!isFingerprint(serverFingerprint) || !publicKeyBytes(recoveryKey)) {
    throw new TypeError('A commitment needs a fingerprint and an ed25519 recovery key');
  }
  const message = lines(['partycast-recovery-commitment-v1', serverFingerprint, recoveryKey]);
  return base64url(createHash('sha256').update(message).digest());
}

export function isRecoveryCommitment(text: string): boolean {
  return decodeBase64url(text, 32) !== undefined;
}

/** Bytes the recovery key signs to enroll `deviceKey`, the new device's member key. */
export function recoverMessage(context: AuthContext, deviceKey: string): Uint8Array {
  if (!publicKeyBytes(deviceKey)) {
    throw new TypeError('The device key must be a well-formed ed25519 key');
  }
  return lines([...contextLines('partycast-recover-v1', context), deviceKey]);
}

/** Signs a recover message with the recovery key derived from `entropy`, erased afterwards. */
export function signRecover(entropy: Uint8Array, context: AuthContext, deviceKey: string): string {
  const message = recoverMessage(context, deviceKey);
  const seed = deriveRecoverySeed(entropy);
  const signature = sign(null, message, signingKeyFromSeed(seed));
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  seed.fill(0);
  return base64url(signature);
}

export function verifyRecover(
  recoveryKey: string,
  context: AuthContext,
  deviceKey: string,
  signature: string,
): boolean {
  return verifySignature(recoveryKey, () => recoverMessage(context, deviceKey), signature);
}

/**
 * Bytes the current recovery key signs to replace itself with `next`, or to remove the phrase
 * with `null` (identity §16.1): `msg("partycast-recovery-change-v1", current, key | "-",
 * boxKey | "-")`.
 */
export function recoveryChangeMessage(
  current: string,
  next: RecoveryPublicKeys | null,
): Uint8Array {
  if (!publicKeyBytes(current) || (next !== null && !publicKeyBytes(next.key))) {
    throw new TypeError('A recovery change names ed25519 recovery keys');
  }
  return lines(['partycast-recovery-change-v1', current, next?.key ?? '-', next?.boxKey ?? '-']);
}

/**
 * Signs the change to `next` with the recovery key derived from `entropy`, the phrase being
 * replaced, whose private key is erased afterwards.
 */
export function signRecoveryChange(entropy: Uint8Array, next: RecoveryPublicKeys | null): string {
  const seed = deriveRecoverySeed(entropy);
  const key = signingKeyFromSeed(seed);
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  seed.fill(0);
  return base64url(sign(null, recoveryChangeMessage(publicKeyString(key), next), key));
}

/** Whether the holder of the recovery key `current` signed the change to `next`. */
export function verifyRecoveryChange(
  current: string,
  next: RecoveryPublicKeys | null,
  signature: string,
): boolean {
  return verifySignature(current, () => recoveryChangeMessage(current, next), signature);
}

export type PhraseCheck = 'matches' | 'doesNotMatch' | 'noRecoveryKey';

/**
 * Checks typed words against `kept`, the recovery public key this device keeps, without
 * contacting a server (identity §14.5). A device that keeps none cannot tell. Throws the
 * `PhraseError` of `decodePhrase` for words that are no phrase.
 */
export function checkPhrase(typed: string, kept: string | undefined): PhraseCheck {
  if (kept === undefined) {
    return 'noRecoveryKey';
  }
  const entropy = decodePhrase(typed);
  const seed = deriveRecoverySeed(entropy);
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  entropy.fill(0);
  const key = publicKeyString(signingKeyFromSeed(seed));
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  seed.fill(0);
  return key === kept ? 'matches' : 'doesNotMatch';
}

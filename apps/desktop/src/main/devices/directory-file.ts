// The on-disk format of the device directory, `devices.json` in the profile (ADR 0032):
// this device and, once linking exists, its siblings. Parsing checks every field and
// throws on anything else; `directory.ts` decides what a damaged file means.

import { isBoxPublicKey, isDeviceId, isOrigin, parsePublicKey } from '@partycast/identity';

export const DIRECTORY_VERSION = 1;

/** A device of this person, as the directory keeps it. */
export interface DirectoryDevice {
  /** `b64u` of 16 bytes (identity §11). */
  readonly deviceId: string;
  /** The name the person gave it; `null` for none. */
  readonly label: string | null;
  /** Its sibling signing key, `ed25519:…`. */
  readonly signKey: string;
  /** Its sibling box key, `b64u` of the X25519 public key. */
  readonly boxKey: string;
  /** The device id of the device that linked it; `null` for a device set up on its own. */
  readonly linkedBy: string | null;
  /** Unix seconds when it was linked, or when this device started keeping a directory. */
  readonly linkedAt: number;
}

/**
 * A sibling: another device of the same person, with its key id on each server it is
 * enrolled on, by origin. This device's own key ids live in the server registry, beside
 * each server's pin, so forgetting a server forgets them.
 */
export interface SiblingDevice extends DirectoryDevice {
  readonly keyIds: Readonly<Record<string, number>>;
  /**
   * Unix seconds when this device learned the sibling was revoked: from then on it is no
   * longer accepted as a sender nor sealed to (ADR 0032). Absent while it is a sibling.
   */
  readonly revokedAt?: number;
}

/** The recovery phrase's public keys (identity §14.2), as the bundle carries them. */
export interface RecoveryKeys {
  /** `ed25519:…` */
  readonly key: string;
  /** `b64u` of the X25519 public key. */
  readonly boxKey: string;
}

export interface DirectoryContents {
  readonly self: DirectoryDevice;
  readonly siblings: readonly SiblingDevice[];
  /** The person's recovery phrase keys, when a sibling or the bundle told of one. */
  readonly recovery?: RecoveryKeys;
}

/** The directory is not one this version can read: damaged, or from a newer version. */
export class UnrecognizedDirectoryError extends Error {
  override readonly name = 'UnrecognizedDirectoryError';
}

export function serializeDirectory(contents: DirectoryContents): string {
  return `${JSON.stringify({ version: DIRECTORY_VERSION, ...contents }, null, 2)}\n`;
}

/** The directory in `text`. Throws `UnrecognizedDirectoryError` unless every part is valid. */
export function parseDirectory(text: string): DirectoryContents {
  const value = parseJson(text);
  const { version, self, siblings, recovery } = isRecord(value) ? value : {};
  const valid =
    version === DIRECTORY_VERSION &&
    isDevice(self) &&
    Array.isArray(siblings) &&
    siblings.every(isSibling) &&
    (recovery === undefined || isRecovery(recovery));
  if (!valid) {
    throw new UnrecognizedDirectoryError('Unrecognized device directory');
  }
  const ids = [self, ...siblings].map((device) => device.deviceId);
  if (new Set(ids).size !== ids.length) {
    throw new UnrecognizedDirectoryError('The device directory lists a device twice');
  }
  const keys = recovery === undefined ? {} : { recovery: pickRecovery(recovery) };
  return { self: pickDevice(self), siblings: siblings.map(pickSibling), ...keys };
}

function pickRecovery({ key, boxKey }: RecoveryKeys): RecoveryKeys {
  return { key, boxKey };
}

/** Whether `value` holds a recovery phrase's public keys. */
export function isRecovery(value: unknown): value is RecoveryKeys {
  const { key, boxKey } = isRecord(value) ? value : {};
  return isSigningKey(key) && typeof boxKey === 'string' && isBoxPublicKey(boxKey);
}

function pickDevice(device: DirectoryDevice): DirectoryDevice {
  const { deviceId, label, signKey, boxKey, linkedBy, linkedAt } = device;
  return { deviceId, label, signKey, boxKey, linkedBy, linkedAt };
}

function pickSibling(sibling: SiblingDevice): SiblingDevice {
  const { revokedAt } = sibling;
  const revoked = revokedAt === undefined ? {} : { revokedAt };
  return { ...pickDevice(sibling), keyIds: { ...sibling.keyIds }, ...revoked };
}

function isDevice(value: unknown): value is DirectoryDevice {
  if (!isRecord(value)) {
    return false;
  }
  const { deviceId, label, signKey, boxKey, linkedBy, linkedAt } = value;
  return (
    typeof deviceId === 'string' &&
    isDeviceId(deviceId) &&
    (label === null || typeof label === 'string') &&
    isSigningKey(signKey) &&
    typeof boxKey === 'string' &&
    isBoxPublicKey(boxKey) &&
    (linkedBy === null || (typeof linkedBy === 'string' && isDeviceId(linkedBy))) &&
    isWireInteger(linkedAt)
  );
}

function isSibling(value: unknown): value is SiblingDevice {
  if (!isDevice(value)) {
    return false;
  }
  const { keyIds, revokedAt } = value as unknown as Record<string, unknown>;
  return (
    isRecord(keyIds) &&
    (revokedAt === undefined || isWireInteger(revokedAt)) &&
    Object.entries(keyIds).every(([origin, id]) => isOrigin(origin) && isWireInteger(id))
  );
}

function isSigningKey(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  try {
    parsePublicKey(value);
    return true;
  } catch {
    return false;
  }
}

function isWireInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new UnrecognizedDirectoryError('The device directory is not JSON');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

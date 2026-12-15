// The on-disk format of the device directory, `devices.json` in the profile (ADR 0032):
// this device and, once linking exists, its siblings. Parsing checks every field and
// throws on anything else; `directory.ts` decides what a damaged file means.

import { isBoxPublicKey, isOrigin, parsePublicKey } from '@partycast/identity';
import { z } from 'zod';

import { documentFormat } from '../document';
import { deviceId, wireInteger } from '../document-fields';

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

/** A sibling signing key, `ed25519:…`. */
const signKey = z.string().refine(isSigningKey);
const boxKey = z.string().refine(isBoxPublicKey);

/** A recovery phrase's public keys, as every document that keeps them reads them. */
export const recoveryKeys: z.ZodType<RecoveryKeys> = z.object({ key: signKey, boxKey });

const device = z.object({
  deviceId,
  label: z.string().nullable(),
  signKey,
  boxKey,
  linkedBy: deviceId.nullable(),
  linkedAt: wireInteger,
});

/** Key ids by origin. Not `z.record`, which skips a `__proto__` key instead of refusing it. */
const keyIds = z.custom<Readonly<Record<string, number>>>(
  (value) =>
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.entries(value).every(([key, id]) => isOrigin(key) && wireInteger.safeParse(id).success),
);

const sibling = device.extend({ keyIds, revokedAt: wireInteger.exactOptional() });

/** `devices.json`. */
export const directoryFile = documentFormat<DirectoryContents>({
  name: 'device directory',
  version: 1,
  schema: z
    .object({ self: device, siblings: z.array(sibling), recovery: recoveryKeys.exactOptional() })
    .refine(({ self, siblings }) => {
      const ids = [self, ...siblings].map((listed) => listed.deviceId);
      return new Set(ids).size === ids.length;
    }, 'a device listed twice'),
});

/** Whether `value` holds a recovery phrase's public keys. */
export function isRecovery(value: unknown): value is RecoveryKeys {
  return recoveryKeys.safeParse(value).success;
}

function isSigningKey(value: string): boolean {
  try {
    parsePublicKey(value);
    return true;
  } catch {
    return false;
  }
}

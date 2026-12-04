import { randomBytes } from 'node:crypto';

import {
  type AuthContext,
  type SiblingPayload,
  type SiblingPublicKeys,
  type StepUp,
  siblingPublicKeys,
} from '@partycast/identity';
import { safeStorage } from 'electron';

import type { SeedProtection } from '../shared/api';
import {
  type MemberSignature,
  memberPublicKey,
  proveStepUp,
  signMemberContext,
} from './member-keys';
import { readOptionalFile, writePrivateFile } from './private-file';
import { parseStoredSeed, type StoredSeed } from './seed-file';
import { openFromSelf, openSibling, type SiblingChecks, sealSibling } from './sibling-keys';

const SEED_BYTES = 32;

/**
 * The device master seed, held only in the main process. Per-server member keys are
 * derived from it as described in `docs/spec/identity.md`.
 */
export class DeviceIdentity {
  /**
   * This device's public sibling keys and device id (identity §11), the same on every
   * server: kept in the main process, and sent to no server outside a sealed payload.
   */
  readonly siblings: SiblingPublicKeys;

  private constructor(
    private readonly seed: Uint8Array,
    readonly protection: SeedProtection,
  ) {
    this.siblings = siblingPublicKeys(seed);
  }

  /**
   * Loads the seed from `file`, creating it on first run. An existing seed is never
   * replaced: if it cannot be read or decrypted this throws instead, because a new
   * seed would silently lose the member's identity on every server.
   */
  static async load(file: string): Promise<DeviceIdentity> {
    const stored = await readStoredSeed(file);
    if (!stored) {
      const seed = new Uint8Array(randomBytes(SEED_BYTES));
      return new DeviceIdentity(seed, await writeSeed(file, seed));
    }
    const { seed, upgrade } = await openSeed(stored);
    const protection = upgrade ? await writeSeed(file, seed) : stored.protection;
    return new DeviceIdentity(seed, protection);
  }

  /** Throws `TypeError` if `fingerprint` is not a server fingerprint. */
  memberPublicKey(fingerprint: string): string {
    return memberPublicKey(this.seed, fingerprint);
  }

  /**
   * Signs the member message for `context` with the key derived for `context.server`.
   * Only the public key and the signature leave this object, never the seed.
   */
  signAuth(context: AuthContext): MemberSignature {
    return signMemberContext(this.seed, context);
  }

  /**
   * The `PartyCast-Proof` value for `stepUp` on `context`'s challenge. Only the step-up
   * service calls this, after the person confirmed the action (`devices/step-up.ts`).
   */
  proveStepUp(context: AuthContext, stepUp: StepUp): string {
    return proveStepUp(this.seed, context, stepUp);
  }

  /** Signs and seals a sibling message (identity §16); see `siblings/sender.ts`. */
  sealSibling(message: { recipient: string; server: string; payload: Uint8Array }): string {
    return sealSibling(this.seed, message);
  }

  /** Opens a sibling message and runs the recipient's checks; throws `SiblingError`. */
  openSibling(wire: string, checks: SiblingChecks): SiblingPayload {
    return openSibling(this.seed, wire, checks);
  }

  /** Opens what was sealed to this device's own sibling box key for `purpose`. */
  openFromSelf(purpose: string, sealed: string): Uint8Array | undefined {
    return openFromSelf(this.seed, purpose, sealed);
  }
}

/** Linux without a keyring "encrypts" with a fixed, public password; that is no protection. */
async function osProtectionAvailable(): Promise<boolean> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    return false;
  }
  if (process.platform !== 'linux') {
    return true;
  }
  const backend = safeStorage.getSelectedStorageBackend();
  return backend !== 'basic_text' && backend !== 'unknown';
}

async function readStoredSeed(file: string): Promise<StoredSeed | undefined> {
  const text = await readOptionalFile(file);
  return text === undefined ? undefined : parseStoredSeed(text, file);
}

/** Decrypts the seed; `upgrade` asks for a rewrite (rotated key, or a keystore appeared). */
async function openSeed(stored: StoredSeed): Promise<{ seed: Uint8Array; upgrade: boolean }> {
  let encoded = stored.seed;
  let upgrade: boolean;
  if (stored.protection === 'os') {
    const decrypted = await safeStorage.decryptStringAsync(Buffer.from(stored.seed, 'base64'));
    encoded = decrypted.result;
    upgrade = decrypted.shouldReEncrypt;
  } else {
    upgrade = await osProtectionAvailable();
  }
  const seed = new Uint8Array(Buffer.from(encoded, 'base64'));
  if (seed.length !== SEED_BYTES) {
    throw new Error('Device seed has the wrong length');
  }
  return { seed, upgrade };
}

/** Writes atomically with owner-only permissions and returns the protection used. */
async function writeSeed(file: string, seed: Uint8Array): Promise<SeedProtection> {
  const protection: SeedProtection = (await osProtectionAvailable()) ? 'os' : 'none';
  const encoded = Buffer.from(seed).toString('base64');
  const stored: StoredSeed = {
    version: 1,
    protection,
    seed:
      protection === 'os'
        ? (await safeStorage.encryptStringAsync(encoded)).toString('base64')
        : encoded,
  };
  await writePrivateFile(file, `${JSON.stringify(stored)}\n`);
  return protection;
}

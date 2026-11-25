import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { deriveMemberSeed, publicKeyString, signingKeyFromSeed } from '@partycast/identity';
import { safeStorage } from 'electron';

import type { SeedProtection } from '../shared/api';

const SEED_BYTES = 32;

/** On-disk format of the device seed file. */
interface StoredSeed {
  readonly version: 1;
  readonly protection: SeedProtection;
  /** Base64 of the seed, or of its `safeStorage` ciphertext when `protection` is `os`. */
  readonly seed: string;
}

/**
 * The device master seed, held only in the main process. Per-server member keys are
 * derived from it as described in `docs/spec/identity.md`.
 */
export class DeviceIdentity {
  private constructor(
    private readonly seed: Uint8Array,
    readonly protection: SeedProtection,
  ) {}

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
    return publicKeyString(signingKeyFromSeed(deriveMemberSeed(this.seed, fingerprint)));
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
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  const value: unknown = JSON.parse(text);
  if (!isStoredSeed(value)) {
    throw new Error(`Unrecognized device seed file: ${file}`);
  }
  return value;
}

function isStoredSeed(value: unknown): value is StoredSeed {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { version, protection, seed } = value as Record<string, unknown>;
  return (
    version === 1 && (protection === 'os' || protection === 'none') && typeof seed === 'string'
  );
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
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp`;
  await writeFile(temporary, `${JSON.stringify(stored)}\n`, { mode: 0o600 });
  await rename(temporary, file);
  return protection;
}

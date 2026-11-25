import type { SeedProtection } from '../shared/api';

/** On-disk format of the device seed file. */
export interface StoredSeed {
  readonly version: 1;
  readonly protection: SeedProtection;
  /** Base64 of the seed, or of its `safeStorage` ciphertext when `protection` is `os`. */
  readonly seed: string;
}

/**
 * Parses the contents of the seed file at `file`. Anything unrecognized throws, because
 * replacing the seed would silently lose the member's identity on every server.
 */
export function parseStoredSeed(text: string, file: string): StoredSeed {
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

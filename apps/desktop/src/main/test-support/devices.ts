// Test doubles and arbitraries for the device directory and the revocation queue.

import { fc } from '@fast-check/vitest';
import { siblingPublicKeys } from '@partycast/identity';

import type { DirectoryStorage } from '../devices/directory';
import type { SiblingDevice } from '../devices/directory-file';
import { seed, serverOrigin } from './arbitraries';

/** A device's public sibling keys and device id, from a random seed. */
export const siblingKeys = seed.map((bytes) => siblingPublicKeys(bytes));

export const label = fc.option(fc.string({ maxLength: 32 }), { nil: null });

/** A sibling with key ids on a few servers. */
export const sibling: fc.Arbitrary<SiblingDevice> = fc
  .record({
    keys: siblingKeys,
    label,
    linkedAt: fc.maxSafeNat(),
    keyIds: fc.dictionary(serverOrigin, fc.maxSafeNat(), { maxKeys: 3 }),
  })
  .map(({ keys, label, linkedAt, keyIds }) => ({
    ...keys,
    label,
    linkedBy: null,
    linkedAt,
    keyIds,
  }));

/** Storage in memory, recording writes and what was set aside. */
export class MemoryFile implements DirectoryStorage {
  readonly writes: string[] = [];
  readonly asides: string[] = [];
  failWrites = false;

  constructor(public text: string | undefined = undefined) {}

  read(): Promise<string | undefined> {
    return Promise.resolve(this.text);
  }

  write(text: string): Promise<void> {
    if (this.failWrites) {
      return Promise.reject(new Error('disk full'));
    }
    this.text = text;
    this.writes.push(text);
    return Promise.resolve();
  }

  setAside(): Promise<void> {
    if (this.text !== undefined) {
      this.asides.push(this.text);
    }
    this.text = undefined;
    return Promise.resolve();
  }
}

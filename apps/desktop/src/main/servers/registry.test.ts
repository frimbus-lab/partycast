import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { MemoryStorage, serverEntries, serverEntry, serverKeys } from '../test-support/servers';
import {
  keyMatches,
  parseRegistry,
  ServerRegistry,
  serializeRegistry,
  UnrecognizedRegistryError,
} from './registry';

describe('registry file', () => {
  test.prop([serverEntries])('round-trips every registry', (entries) => {
    expect(parseRegistry(serializeRegistry(entries))).toEqual(entries);
  });

  test.prop([serverEntries])('keeps only known fields', (entries) => {
    const servers = entries.map((entry) => ({ ...entry, extra: true }));
    expect(parseRegistry(JSON.stringify({ version: 1, servers }))).toEqual(entries);
  });

  test.prop([
    serverEntry,
    serverKeys,
    fc.constantFrom(
      { origin: 'http://amigos.example.com' },
      { origin: 'https://amigos.example.com/' },
      { fingerprint: 'pc1-short' },
      { key: 'ed25519:AAAA' },
      { name: 7 },
      { addedAt: -1 },
      { addedAt: 1.5 },
      { addedAt: '1' },
      { keyId: -1 },
      { keyId: '3' },
      { signedOut: false },
    ),
  ])('refuses an entry that breaks any rule', (entry, otherKeys, change) => {
    const servers = [{ ...entry, ...change }];
    expect(() => parseRegistry(JSON.stringify({ version: 1, servers }))).toThrow();
    const mismatched = [{ ...entry, key: otherKeys.key }];
    fc.pre(otherKeys.fingerprint !== entry.fingerprint);
    expect(() => parseRegistry(JSON.stringify({ version: 1, servers: mismatched }))).toThrow();
  });

  test.prop([serverEntry])('refuses an origin listed twice', (entry) => {
    const text = JSON.stringify({ version: 1, servers: [entry, { ...entry, addedAt: 0 }] });
    expect(() => parseRegistry(text)).toThrow('twice');
  });

  it.each([
    '{"version":2,"servers":[]}',
    '{"servers":[]}',
    '{"version":1,"servers":{}}',
    '{"version":1,"servers":[null]}',
    '[]',
    'null',
    '1',
  ])('refuses %s', (text) => {
    expect(() => parseRegistry(text)).toThrow('Unrecognized server registry file');
  });

  it('refuses text that is not JSON', () => {
    expect(() => parseRegistry('{')).toThrow(UnrecognizedRegistryError);
  });
});

describe('ServerRegistry', () => {
  it('starts empty when nothing is stored', async () => {
    const registry = await ServerRegistry.load(new MemoryStorage());
    expect(registry.list()).toEqual([]);
  });

  test.prop([serverEntries])('loads what it saved, in joining order', async (entries) => {
    const storage = new MemoryStorage();
    const registry = await ServerRegistry.load(storage);
    await Promise.all(entries.map((entry) => registry.save(entry)));
    const reloaded = await ServerRegistry.load(storage);
    const byAge = [...entries].sort((a, b) => a.addedAt - b.addedAt);
    expect(reloaded.list()).toEqual(byAge);
    expect(registry.list()).toEqual(byAge);
    for (const entry of entries) {
      expect(reloaded.get(entry.origin)).toEqual(entry);
    }
  });

  test.prop([serverEntry, fc.string()])('replaces the entry for an origin', async (entry, name) => {
    const registry = await ServerRegistry.load(new MemoryStorage());
    await registry.save(entry);
    await registry.save({ ...entry, name });
    expect(registry.list()).toEqual([{ ...entry, name }]);
  });

  test.prop([serverEntry, serverEntry])(
    'keeps its entries unchanged when a write fails, and recovers',
    async (first, second) => {
      fc.pre(first.origin !== second.origin);
      const storage = new MemoryStorage();
      const registry = await ServerRegistry.load(storage);
      await registry.save(first);
      storage.failWrites = true;
      await expect(registry.save(second)).rejects.toThrow('disk full');
      expect(registry.list()).toEqual([first]);
      storage.failWrites = false;
      await registry.save(second);
      expect(registry.get(second.origin)).toEqual(second);
    },
  );

  test.prop([serverEntries])('removes an entry once that is stored', async (entries) => {
    fc.pre(entries.length > 0);
    const storage = new MemoryStorage();
    const registry = await ServerRegistry.load(storage);
    await Promise.all(entries.map((entry) => registry.save(entry)));
    const [removed, ...kept] = entries;
    await registry.remove(removed?.origin ?? '');
    const reloaded = await ServerRegistry.load(storage);
    expect(reloaded.get(removed?.origin ?? '')).toBeUndefined();
    expect(reloaded.list()).toEqual([...kept].sort((a, b) => a.addedAt - b.addedAt));
  });

  test.prop([serverEntry, fc.maxSafeNat()])(
    'records a key id and a sign-out, and clears them',
    async (entry, keyId) => {
      const storage = new MemoryStorage();
      const registry = await ServerRegistry.load(storage);
      await registry.save(entry);
      await registry.patch(entry.origin, { keyId, signedOut: true });
      const reloaded = await ServerRegistry.load(storage);
      expect(reloaded.get(entry.origin)).toEqual({ ...entry, keyId, signedOut: true });
      await registry.patch(entry.origin, { keyId: undefined, signedOut: undefined });
      const { keyId: _, signedOut: __, ...plain } = entry;
      expect((await ServerRegistry.load(storage)).get(entry.origin)).toEqual(plain);
    },
  );

  test.prop([serverEntry])('patches nothing for a server not joined', async (entry) => {
    const registry = await ServerRegistry.load(new MemoryStorage());
    await registry.patch(entry.origin, { keyId: 1 });
    expect(registry.list()).toEqual([]);
  });

  it('refuses to load a file it does not recognize', async () => {
    await expect(ServerRegistry.load(new MemoryStorage('{"version":9}'))).rejects.toThrow();
  });
});

describe('keyMatches', () => {
  test.prop([serverKeys])('accepts a key with its own fingerprint', ({ key, fingerprint }) => {
    expect(keyMatches(key, fingerprint)).toBe(true);
  });

  test.prop([serverKeys, serverKeys])('refuses another key', (first, second) => {
    fc.pre(first.key !== second.key);
    expect(keyMatches(second.key, first.fingerprint)).toBe(false);
  });

  it('refuses a malformed key', () => {
    expect(keyMatches('ed25519:', 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv')).toBe(false);
  });
});

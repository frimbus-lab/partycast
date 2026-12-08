import { fc, test } from '@fast-check/vitest';
import { describe, expect, it, vi } from 'vitest';

import { MemoryFile } from '../test-support/devices';
import { serverEntries, serverEntry, serverKeys } from '../test-support/servers';
import { keyMatches, registryFile, ServerRegistry } from './registry';

const parse = (servers: unknown) => registryFile.parse(JSON.stringify({ version: 1, servers }));

describe('registry file', () => {
  test.prop([serverEntries])('round-trips every registry', (servers) => {
    const text = registryFile.serialize({ servers });
    expect(registryFile.parse(text)).toEqual({ servers });
    expect(registryFile.serialize(registryFile.parse(text))).toBe(text);
  });

  test.prop([serverEntries])('keeps only known fields', (entries) => {
    expect(parse(entries.map((entry) => ({ ...entry, extra: true })))).toEqual({
      servers: entries,
    });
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
    expect(() => parse([{ ...entry, ...change }])).toThrow('Unrecognized server registry file');
    fc.pre(otherKeys.fingerprint !== entry.fingerprint);
    expect(() => parse([{ ...entry, key: otherKeys.key }])).toThrow('not the pinned key');
  });

  test.prop([serverEntry])('refuses an origin listed twice', (entry) => {
    expect(() => parse([entry, { ...entry, addedAt: 0 }])).toThrow('twice');
  });

  it.each([undefined, {}, [null]])('refuses %j for its servers', (servers) => {
    expect(() => parse(servers)).toThrow('Unrecognized server registry file');
  });
});

describe('ServerRegistry', () => {
  it('starts empty when nothing is stored', async () => {
    const registry = await ServerRegistry.load(new MemoryFile());
    expect(registry.list()).toEqual([]);
  });

  test.prop([serverEntries])('loads what it saved, in joining order', async (entries) => {
    const storage = new MemoryFile();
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
    const registry = await ServerRegistry.load(new MemoryFile());
    await registry.save(entry);
    await registry.save({ ...entry, name });
    expect(registry.list()).toEqual([{ ...entry, name }]);
  });

  test.prop([serverEntry, serverEntry])(
    'keeps its entries unchanged when a write fails, and recovers',
    async (first, second) => {
      fc.pre(first.origin !== second.origin);
      const storage = new MemoryFile();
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
    const storage = new MemoryFile();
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
      const storage = new MemoryFile();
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
    const registry = await ServerRegistry.load(new MemoryFile());
    await registry.patch(entry.origin, { keyId: 1 });
    expect(registry.list()).toEqual([]);
  });

  it('sets a file it does not recognize aside, and starts with no servers', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = new MemoryFile('{"version":9}');
    expect((await ServerRegistry.load(storage)).list()).toEqual([]);
    expect(storage.asides).toEqual(['{"version":9}']);
    expect(storage.writes).toEqual([]);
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

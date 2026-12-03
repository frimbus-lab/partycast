import { fc, test } from '@fast-check/vitest';
import type { SiblingPublicKeys } from '@partycast/identity';
import { describe, expect, it, vi } from 'vitest';

import { serverOrigin } from '../test-support/arbitraries';
import { label, MemoryFile, sibling, siblingKeys } from '../test-support/devices';
import { DeviceDirectory } from './directory';
import { parseDirectory, serializeDirectory } from './directory-file';

const NOW = 1_700_000_000;
const now = () => NOW;

describe('the device directory file', () => {
  test.prop([siblingKeys, fc.array(sibling, { maxLength: 3 })])(
    'round-trips this device and its siblings',
    (keys, siblings) => {
      fc.pre(new Set([keys, ...siblings].map((d) => d.deviceId)).size === siblings.length + 1);
      const self = { ...keys, label: 'Desk', linkedBy: null, linkedAt: NOW };
      expect(parseDirectory(serializeDirectory({ self, siblings }))).toEqual({ self, siblings });
    },
  );

  test.prop([
    siblingKeys,
    fc.constantFrom(
      { deviceId: 'short' },
      { label: 3 },
      { signKey: 'ed25519:AAAA' },
      { boxKey: '' },
      { linkedBy: 'nope' },
      { linkedAt: -1 },
      { keyIds: { 'http://a.example': 1 } },
      { keyIds: { 'https://a.example': -1 } },
      { keyIds: [] },
    ),
  ])('refuses a device that breaks any rule', (keys, change) => {
    const device = { ...keys, label: null, linkedBy: null, linkedAt: NOW, keyIds: {} };
    const self = { ...keys, label: null, linkedBy: null, linkedAt: NOW };
    const text = JSON.stringify({ version: 1, self, siblings: [{ ...device, ...change }] });
    expect(() => parseDirectory(text)).toThrow('Unrecognized');
  });

  test.prop([siblingKeys])('refuses a device listed twice', (keys) => {
    const self = { ...keys, label: null, linkedBy: null, linkedAt: NOW };
    const text = JSON.stringify({ version: 1, self, siblings: [{ ...self, keyIds: {} }] });
    expect(() => parseDirectory(text)).toThrow('twice');
  });

  it.each(['{', 'null', '{"version":2}', '{"version":1,"self":{},"siblings":[]}'])(
    'refuses %s',
    (text) => {
      expect(() => parseDirectory(text)).toThrow();
    },
  );
});

describe('DeviceDirectory', () => {
  test.prop([siblingKeys])('starts with this device alone, and writes it', async (keys) => {
    const storage = new MemoryFile();
    const directory = await DeviceDirectory.open({ storage, self: keys, now });
    const self = { ...keys, label: null, linkedBy: null, linkedAt: NOW };
    expect(directory.self).toEqual(self);
    expect(directory.siblings).toEqual([]);
    expect(parseDirectory(storage.text ?? '')).toEqual({ self, siblings: [] });
  });

  test.prop([siblingKeys, sibling])('loads what it stored, unchanged', async (keys, other) => {
    const self = { ...keys, label: 'Desk', linkedBy: null, linkedAt: 5 };
    const storage = new MemoryFile(serializeDirectory({ self, siblings: [other] }));
    const directory = await DeviceDirectory.open({ storage, self: keys, now });
    expect(directory.self).toEqual(self);
    expect(directory.find(other.deviceId)).toEqual(other);
    expect(directory.find(keys.deviceId)).toEqual(self);
    expect(storage.writes).toEqual([]);
  });

  it.each(['{', '{"version":9}'])('sets a damaged file aside and starts again', async (text) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const [keys] = fc.sample(siblingKeys, 1) as [SiblingPublicKeys];
    const storage = new MemoryFile(text);
    const directory = await DeviceDirectory.open({ storage, self: keys, now });
    expect(storage.asides).toEqual([text]);
    expect(directory.self.deviceId).toBe(keys.deviceId);
    expect(warn).toHaveBeenCalled();
  });

  test.prop([siblingKeys, siblingKeys])(
    'starts again when the file belongs to another seed',
    async (keys, others) => {
      fc.pre(keys.deviceId !== others.deviceId);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const self = { ...others, label: null, linkedBy: null, linkedAt: 5 };
      const text = serializeDirectory({ self, siblings: [] });
      const storage = new MemoryFile(text);
      const directory = await DeviceDirectory.open({ storage, self: keys, now });
      expect(storage.asides).toEqual([text]);
      expect(directory.self).toEqual({ ...keys, label: null, linkedBy: null, linkedAt: NOW });
    },
  );

  it('lets a read error through, so the start-up says what failed', async () => {
    const storage = new MemoryFile();
    storage.read = () => Promise.reject(new Error('EACCES'));
    const [keys] = fc.sample(siblingKeys, 1) as [SiblingPublicKeys];
    await expect(DeviceDirectory.open({ storage, self: keys, now })).rejects.toThrow('EACCES');
  });

  test.prop([siblingKeys, sibling, label, serverOrigin, fc.maxSafeNat()])(
    'renames devices and records sibling key ids, once stored',
    async (keys, other, name, origin, keyId) => {
      fc.pre(keys.deviceId !== other.deviceId);
      const self = { ...keys, label: null, linkedBy: null, linkedAt: 5 };
      const storage = new MemoryFile(serializeDirectory({ self, siblings: [other] }));
      const directory = await DeviceDirectory.open({ storage, self: keys, now });
      await directory.rename(keys.deviceId, name);
      await directory.rename(other.deviceId, 'Phone');
      await directory.setKeyId(other.deviceId, origin, keyId);
      const reloaded = await DeviceDirectory.open({ storage, self: keys, now });
      expect(reloaded.self.label).toBe(name);
      expect(reloaded.siblings).toEqual([
        { ...other, label: 'Phone', keyIds: { ...other.keyIds, [origin]: keyId } },
      ]);
      await directory.setKeyId(other.deviceId, origin, undefined);
      expect(directory.siblings[0]?.keyIds[origin]).toBeUndefined();
    },
  );

  test.prop([siblingKeys])('keeps the old state when a write fails', async (keys) => {
    const storage = new MemoryFile();
    const directory = await DeviceDirectory.open({ storage, self: keys, now });
    storage.failWrites = true;
    await expect(directory.rename(keys.deviceId, 'Desk')).rejects.toThrow('disk full');
    expect(directory.self.label).toBeNull();
  });
});

describe('linking in the directory', () => {
  test.prop([siblingKeys, sibling, label])(
    'adds a sibling once, replaces it when it comes again, and records this device’s link',
    async (keys, other, name) => {
      fc.pre(other.deviceId !== keys.deviceId);
      const directory = await DeviceDirectory.open({ storage: new MemoryFile(), self: keys, now });
      await directory.addSibling(other);
      await directory.addSibling({ ...other, label: name });
      expect(directory.siblings).toEqual([{ ...other, label: name }]);
      await directory.addSibling({ ...other, ...keys, keyIds: {} });
      expect(directory.siblings).toHaveLength(1);
      await directory.linked({ label: name, linkedBy: other.deviceId, linkedAt: 3 });
      expect(directory.self).toMatchObject({ label: name, linkedBy: other.deviceId, linkedAt: 3 });
    },
  );
});

describe('the directory and linked devices keeping up to date', () => {
  test.prop([siblingKeys, sibling])(
    'keeps a revoked sibling and the recovery keys',
    (keys, other) => {
      fc.pre(keys.deviceId !== other.deviceId);
      const self = { ...keys, label: null, linkedBy: null, linkedAt: NOW };
      const recovery = { key: other.signKey, boxKey: other.boxKey };
      const contents = { self, siblings: [{ ...other, revokedAt: 3 }], recovery };
      expect(parseDirectory(serializeDirectory(contents))).toEqual(contents);
      const bad = JSON.stringify({ version: 1, self, siblings: [], recovery: { key: 'x' } });
      expect(() => parseDirectory(bad)).toThrow('Unrecognized');
      const late = JSON.stringify({ version: 1, self, siblings: [{ ...other, revokedAt: -1 }] });
      expect(() => parseDirectory(late)).toThrow('Unrecognized');
    },
  );

  it('stops accepting a revoked sibling, keeps the first revocation, and keeps the recovery keys', async () => {
    const [keys, other] = fc.sample(siblingKeys, { numRuns: 2, seed: 9 }) as [
      SiblingPublicKeys,
      SiblingPublicKeys,
    ];
    const directory = await DeviceDirectory.open({ storage: new MemoryFile(), self: keys, now });
    await directory.addSibling({ ...other, label: null, linkedBy: null, linkedAt: 1, keyIds: {} });
    expect(directory.signKeyOf(other.deviceId)).toBe(other.signKey);
    expect(directory.signKeyOf(keys.deviceId)).toBeUndefined();
    await directory.setRecovery({ key: other.signKey, boxKey: other.boxKey });
    await directory.revoke(other.deviceId, 5);
    await directory.revoke(other.deviceId, 9);
    expect(directory.signKeyOf(other.deviceId)).toBeUndefined();
    expect(directory.current).toEqual([]);
    expect(directory.siblings[0]?.revokedAt).toBe(5);
    await directory.rename(keys.deviceId, 'Desk');
    expect(directory.recovery).toEqual({ key: other.signKey, boxKey: other.boxKey });
    await directory.setRecovery(null);
    expect(directory.recovery).toBeUndefined();
  });
});

// The trust rule of identity §16.2 in every branch: keys a device makes itself, a proven
// change, a change confirmed, declined, trusted after seven days, dropped when its sender
// is revoked first, replaced by a newer one, and all of it across a restart.

import { randomBytes } from 'node:crypto';

import { recoveryPublicKeys, siblingPublicKeys, signRecoveryChange } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DeviceDirectory } from '../devices/directory';
import { MemoryFile } from '../test-support/devices';
import { clock } from '../test-support/phrase';
import { settle } from '../test-support/siblings';
import { openTrust } from './setup';
import { TRUST_WAIT_S } from './trust';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const DAY_MS = 86_400_000;
const entropy = (byte: number) => new Uint8Array(16).fill(byte);
const OLD = recoveryPublicKeys(entropy(1));
const NEW = recoveryPublicKeys(entropy(2));
const ATTACKER = recoveryPublicKeys(entropy(3));
const now = () => Math.floor(Date.now() / 1000);

/** A device with one sibling, `laptop`; its files in memory, kept to reopen it. */
async function device(files = new Map<string, MemoryFile>()) {
  const storage = (name: string) =>
    files.get(name) ?? files.set(name, new MemoryFile()).get(name) ?? new MemoryFile();
  const self = siblingPublicKeys(new Uint8Array(32).fill(9));
  const directory = await DeviceDirectory.open({ storage: storage('devices.json'), self, now });
  const laptop = siblingPublicKeys(new Uint8Array(32).fill(8));
  if (!directory.find(laptop.deviceId)) {
    await directory.addSibling({
      ...laptop,
      label: 'Laptop',
      linkedBy: null,
      linkedAt: 1,
      keyIds: {},
    });
  }
  const late = { changed: vi.fn(), servers: { trustChanged: vi.fn(() => Promise.resolve()) } };
  const trust = await openTrust({ profile: '', directory, late: late as never, clock, storage });
  return { trust, directory, laptop: laptop.deviceId, files, late };
}

describe('keys this device makes itself', () => {
  it('are trusted at once, and so is removing them, each telling the servers', async () => {
    const { trust, late } = await device();
    await trust.adoptOwn(OLD);
    expect(trust.trusted).toEqual(OLD);
    await trust.adoptOwn(null);
    expect(trust.trusted).toBeNull();
    expect(late.servers.trustChanged).toHaveBeenCalledTimes(2);
  });
});

describe('a sibling’s recovery message', () => {
  it('with a proof by the trusted key is trusted at once', async () => {
    const { trust, laptop } = await device();
    await trust.adoptOwn(OLD);
    const proof = signRecoveryChange(entropy(1), NEW);
    await trust.received({ recovery: NEW, proof }, laptop, now());
    expect(trust.trusted).toEqual(NEW);
    expect(trust.pending).toBeNull();
    await trust.received(
      { recovery: null, proof: signRecoveryChange(entropy(2), null) },
      laptop,
      now(),
    );
    expect(trust.trusted).toBeNull();
  });

  it('with a proof by another key, or for other keys, or none, only waits', async () => {
    const { trust, laptop } = await device();
    await trust.adoptOwn(OLD);
    const byAttacker = signRecoveryChange(entropy(3), ATTACKER);
    await trust.received({ recovery: ATTACKER, proof: byAttacker }, laptop, now());
    expect(trust.trusted).toEqual(OLD);
    expect(trust.pending).toMatchObject({ keys: ATTACKER, from: laptop });
    const forOther = signRecoveryChange(entropy(1), NEW);
    await trust.received({ recovery: ATTACKER, proof: forOther }, laptop, now());
    expect(trust.trusted).toEqual(OLD);
  });

  it('on a device that trusts none waits too, even with a proof', async () => {
    const { trust, laptop } = await device();
    await trust.received(
      { recovery: NEW, proof: signRecoveryChange(entropy(1), NEW) },
      laptop,
      now(),
    );
    expect(trust.trusted).toBeNull();
    expect(trust.pending?.keys).toEqual(NEW);
  });

  it('naming the keys already trusted changes nothing', async () => {
    const { trust, laptop } = await device();
    await trust.adoptOwn(OLD);
    await trust.received({ recovery: OLD }, laptop, now());
    expect(trust.pending).toBeNull();
  });
});

describe('a pending change', () => {
  it('is trusted once the person confirms it', async () => {
    const { trust, laptop } = await device();
    await trust.received({ recovery: NEW }, laptop, now());
    expect(await trust.confirm()).toEqual({ keys: NEW });
    expect(trust.trusted).toEqual(NEW);
    expect(trust.pending).toBeNull();
    expect(await trust.confirm()).toBeUndefined();
  });

  it('is dropped when the person declines, keeping what was trusted', async () => {
    const { trust, laptop } = await device();
    await trust.adoptOwn(OLD);
    await trust.received({ recovery: null }, laptop, now());
    expect(await trust.decline()).toBe(true);
    expect(trust.trusted).toEqual(OLD);
    expect(await trust.decline()).toBe(false);
  });

  it('is trusted seven days after it arrived, not a moment before', async () => {
    const { trust, laptop } = await device();
    await trust.adoptOwn(OLD);
    await trust.received({ recovery: NEW }, laptop, now());
    await settle(TRUST_WAIT_S * 1000 - 1000);
    expect(trust.trusted).toEqual(OLD);
    await settle(1000);
    expect(trust.trusted).toEqual(NEW);
  });

  it('is dropped when its sender is revoked before the seven days end', async () => {
    const { trust, directory, laptop } = await device();
    await trust.adoptOwn(OLD);
    await trust.received({ recovery: ATTACKER }, laptop, now());
    await settle(3 * DAY_MS);
    await directory.revoke(laptop, now());
    await settle(5 * DAY_MS);
    expect(trust.trusted).toEqual(OLD);
    expect(trust.pending).toBeNull();
  });

  it('is replaced by a newer one, whose wait starts again, and not by an older one', async () => {
    const { trust, laptop } = await device();
    const sentAt = now();
    await trust.received({ recovery: ATTACKER }, laptop, sentAt);
    await settle(6 * DAY_MS);
    await trust.received({ recovery: NEW }, laptop, sentAt + 1);
    await trust.received({ recovery: OLD }, laptop, sentAt - 1);
    expect(trust.pending?.keys).toEqual(NEW);
    await settle(2 * DAY_MS);
    expect(trust.trusted).toBeNull();
    await settle(5 * DAY_MS);
    expect(trust.trusted).toEqual(NEW);
  });

  it('survives a restart, and is settled by the time that passed meanwhile', async () => {
    const first = await device();
    await first.trust.received({ recovery: NEW }, first.laptop, now());
    first.trust.stop();
    const again = await device(first.files);
    expect(again.trust.pending).toMatchObject({ keys: NEW, from: first.laptop });
    again.trust.stop();
    vi.setSystemTime(Date.now() + 8 * DAY_MS);
    const later = await device(first.files);
    expect(later.trust.trusted).toEqual(NEW);
    expect(later.trust.pending).toBeNull();
  });

  it('whose sender was revoked while the app was closed is dropped on opening', async () => {
    const first = await device();
    await first.trust.received({ recovery: ATTACKER }, first.laptop, now());
    first.trust.stop();
    await first.directory.revoke(first.laptop, now() + 60);
    vi.setSystemTime(Date.now() + 30 * DAY_MS);
    const later = await device(first.files);
    expect(later.trust.trusted).toBeNull();
    expect(later.trust.pending).toBeNull();
  });

  it('from a device this one does not know is dropped', async () => {
    const { trust } = await device();
    const stranger = siblingPublicKeys(new Uint8Array(randomBytes(32))).deviceId;
    await trust.received({ recovery: NEW }, stranger, now());
    await trust.settle();
    expect(trust.pending).toBeNull();
  });
});

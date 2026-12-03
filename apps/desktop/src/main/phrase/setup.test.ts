// The phrase wired as the app wires it: its files in the profile, the queue running, the
// handlers answering, the server list followed, and everything stopped on quitting.

import { recoveryPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { memberPublicKey } from '../member-keys';
import { FakeServer } from '../test-support/fake-server';
import { clock, FakeScreens, phraseDevice } from '../test-support/phrase';
import { settle } from '../test-support/siblings';
import { type LateTrust, openPhrase } from './setup';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const KEYS = recoveryPublicKeys(new Uint8Array(16).fill(3));

async function opened() {
  const amigos = new FakeServer('https://amigos.example.com');
  const later = new FakeServer('https://later.example.com');
  const device = await phraseDevice([amigos, later], [amigos]);
  const late: LateTrust = {};
  const screens = new FakeScreens();
  const changed = vi.fn();
  const phrase = await openPhrase({
    ...{ profile: '', trust: device.trust, late, sign: device.sign, screens, changed, clock },
    devices: device,
    servers: device.serverService,
    announce: vi.fn(() => Promise.resolve()),
    confirm: () => Promise.resolve(true),
    confirmAddress: () => Promise.resolve(true),
    serversChanged: vi.fn(),
    progress: vi.fn(),
    storage: device.storage,
  });
  return { amigos, later, device, late, screens, changed, phrase };
}

describe('openPhrase', () => {
  it('answers the main window, and suggests nothing on first use', async () => {
    const { amigos, phrase } = await opened();
    const status = await phrase.handlers.status();
    expect(status).toEqual({
      kept: false,
      pendingChange: null,
      servers: [{ origin: amigos.origin, name: amigos.name, phrase: { state: 'none' } }],
      nudge: null,
    });
    phrase.stop();
  });

  it('commits the trusted keys on a server joined later, and stops on quitting', async () => {
    const { later, device, late, screens, phrase } = await opened();
    expect(late.servers).toBeDefined();
    await device.trust.adoptOwn(KEYS);
    const keyId = later.devices.enroll(memberPublicKey(device.seed, later.fingerprint), 1);
    const { origin, fingerprint, key, name } = later;
    await device.registry.save({ origin, fingerprint, key, name, addedAt: 3, keyId });
    await settle();
    expect(later.phrase.phraseOf(1).commitment).not.toBeNull();
    phrase.stop();
    expect(screens.closed).toBe(1);
  });
});

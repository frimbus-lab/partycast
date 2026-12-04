// The phrase wired as the app wires it: its files in the profile, the queue running, the
// handlers answering, the server list followed, and everything stopped on quitting. The
// renderer's arguments are checked, and a flow that fails answers as cancelled.

import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { recoveryPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FIRST_DELAY_MS } from '../devices/queue';
import { memberPublicKey } from '../member-keys';
import { FakeServer } from '../test-support/fake-server';
import { clock, FakeScreens, phraseDevice } from '../test-support/phrase';
import { settle } from '../test-support/siblings';
import { type LateTrust, openPhrase, openTrust } from './setup';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const KEYS = recoveryPublicKeys(new Uint8Array(16).fill(3));

async function opened(files: { profile?: string } = {}) {
  const amigos = new FakeServer('https://amigos.example.com');
  const later = new FakeServer('https://later.example.com');
  const device = await phraseDevice([amigos, later], [amigos]);
  const late: LateTrust = {};
  const screens = new FakeScreens();
  const changed = vi.fn();
  const phrase = await openPhrase({
    ...{ profile: '', trust: device.trust, late, sign: device.sign, screens, changed },
    devices: device,
    servers: device.serverService,
    announce: vi.fn(() => Promise.resolve()),
    confirm: () => Promise.resolve(true),
    serversChanged: vi.fn(),
    progress: vi.fn(),
    ...(files.profile === undefined ? { clock, storage: device.storage } : files),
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

describe('the files in the profile', () => {
  it('are the private files of the profile when no storage is given', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'partycast-phrase-'));
    try {
      const { device, phrase } = await opened({ profile });
      const late: LateTrust = {};
      const trust = await openTrust({ profile, directory: device.directory, late });
      expect(trust.trusted).toEqual(device.trust.trusted);
      expect(await phrase.handlers.status()).toMatchObject({ kept: false });
      expect(await readdir(profile)).toContain('recovery-nudges.json');
      phrase.stop();
      trust.stop();
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  });
});

describe('a server joined while it does not answer', () => {
  it('lists the commitment as queued, and delivers it once the server answers', async () => {
    const { later, device, phrase } = await opened();
    await device.trust.adoptOwn(KEYS);
    await settle();
    later.answers.discovery = () => Promise.reject(new Error('offline'));
    const keyId = later.devices.enroll(memberPublicKey(device.seed, later.fingerprint), 1);
    const { origin, fingerprint, key, name } = later;
    await device.registry.save({ origin, fingerprint, key, name, addedAt: 3, keyId });
    await settle();
    const { servers } = await phrase.handlers.status();
    expect(servers.find((s) => s.origin === origin)?.phrase).toEqual({ state: 'queued' });
    delete later.answers.discovery;
    await settle(FIRST_DELAY_MS);
    expect(later.phrase.phraseOf(1).commitment).not.toBeNull();
    phrase.stop();
  });
});

describe('the handlers', () => {
  it('ignore a suggestion or an origin that is not one', async () => {
    const { phrase, changed } = await opened();
    changed.mockClear();
    await phrase.handlers.dismissNudge('someday');
    await phrase.handlers.updated('not an origin');
    await phrase.handlers.updated(42);
    expect(changed).not.toHaveBeenCalled();
    await phrase.handlers.dismissNudge('week');
    expect(changed).toHaveBeenCalledTimes(1);
    phrase.stop();
  });

  it('answer a failed flow as cancelled, logging no more than that it failed', async () => {
    const { phrase, screens } = await opened();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    screens.show = () => Promise.reject('the window is gone');
    expect(await phrase.handlers.create()).toBe('cancelled');
    expect(logged.mock.calls).toEqual([['A recovery phrase request failed (Error)']]);
    logged.mockRestore();
    phrase.stop();
  });
});

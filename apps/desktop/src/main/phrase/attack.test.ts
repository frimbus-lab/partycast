// A stolen, unlocked device sends its sibling an attacker's recovery keys. Without the
// trust rule of identity §16.2, the sibling would commit them, at once, on every server it
// joins afterwards, which would undo the server's seven-day protection. With it, the keys
// wait; revoking the stolen device within the week drops them, and the attacker's
// commitment is registered nowhere, however much time passes.

import { recoveryCommitment, recoveryPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { memberPublicKey } from '../member-keys';
import { MemoryFile } from '../test-support/devices';
import { FakeServer } from '../test-support/fake-server';
import { clock } from '../test-support/phrase';
import { link, receive, type SiblingDevice, settle, siblingDevice } from '../test-support/siblings';
import { PhraseQueue } from './queue';
import { PhraseServers } from './servers';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const DAY_MS = 86_400_000;
const OWNER = recoveryPublicKeys(new Uint8Array(16).fill(1));
const ATTACKER = recoveryPublicKeys(new Uint8Array(16).fill(66));

/** The phrase machinery of `device`, which commits and seals what it trusts. */
async function phraseOf(device: SiblingDevice) {
  const queue = await PhraseQueue.open({
    storage: new MemoryFile(),
    clock,
    deliver: () => Promise.resolve('retry'),
    onChange: vi.fn(),
  });
  const now = () => Math.floor(Date.now() / 1000);
  const { network, sessions, registry, stepUp, trust } = device;
  const trusted = () => trust.trusted;
  return new PhraseServers({
    network,
    sessions,
    registry,
    queue,
    trusted,
    confirmed: () => stepUp.confirmed(),
    now,
  });
}

/** `device` joins `server` as member 1 there, and the phrase hears of it. */
async function join(device: SiblingDevice, server: FakeServer, servers: PhraseServers) {
  const keyId = server.devices.enroll(memberPublicKey(device.seed, server.fingerprint), 1);
  const { origin, fingerprint, key, name } = server;
  await device.registry.save({ origin, fingerprint, key, name, addedAt: 9, keyId });
  await servers.serversChanged();
}

async function setting(trusted: typeof OWNER | null) {
  const amigos = new FakeServer('https://amigos.example.com');
  const later = new FakeServer('https://later.example.com');
  const world = [amigos, later];
  const stolen = await siblingDevice(world, [amigos]);
  const owner = await siblingDevice(world, [amigos]);
  await link([stolen, owner]);
  if (trusted) {
    await owner.trust.adoptOwn(trusted);
  }
  return { amigos, later, stolen, owner, servers: await phraseOf(owner) };
}

describe('a stolen device sending an attacker’s recovery keys', () => {
  it('commits them nowhere once it is revoked within the week, however long after', async () => {
    const { amigos, later, stolen, owner, servers } = await setting(null);
    await stolen.sync.recoveryChanged(ATTACKER);
    await settle();
    await receive(owner, amigos);
    expect(owner.trust.pending?.keys).toEqual(ATTACKER);
    expect(owner.trust.trusted).toBeNull();
    await settle(3 * DAY_MS);
    await owner.sync.revoked(stolen.self.deviceId);
    await settle(30 * DAY_MS);
    await join(owner, later, servers);
    expect(owner.trust.trusted).toBeNull();
    expect(owner.trust.pending).toBeNull();
    for (const server of [amigos, later]) {
      expect(server.phrase.seen).not.toContain(
        recoveryCommitment(server.fingerprint, ATTACKER.key),
      );
      expect(server.phrase.phraseOf(1).snapshot).toBeNull();
    }
  });

  it('keeps committing the owner’s keys meanwhile, and only those', async () => {
    const { amigos, later, stolen, owner, servers } = await setting(OWNER);
    await stolen.sync.recoveryChanged(ATTACKER);
    await settle();
    await receive(owner, amigos);
    await join(owner, later, servers);
    expect(later.phrase.phraseOf(1).commitment).toBe(
      recoveryCommitment(later.fingerprint, OWNER.key),
    );
    expect(later.phrase.seen).toEqual(new Set([recoveryCommitment(later.fingerprint, OWNER.key)]));
    expect(owner.trust.trusted).toEqual(OWNER);
  });

  it('would be trusted after the week if nobody revoked the device: the week is the defence', async () => {
    const { amigos, stolen, owner } = await setting(OWNER);
    await stolen.sync.recoveryChanged(ATTACKER);
    await settle();
    await receive(owner, amigos);
    await settle(7 * DAY_MS);
    expect(owner.trust.trusted).toEqual(ATTACKER);
  });
});

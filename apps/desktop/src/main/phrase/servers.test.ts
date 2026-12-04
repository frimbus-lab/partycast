// The phrase across servers: snapshots follow the server list and the trusted keys, a
// server joined later gets the trusted commitment unless it has a phrase or a change
// already, and the retry queue keeps what a server did not take, with backoff, until it
// does or the task is moot.

import {
  deriveRecoveryBoxKey,
  openSnapshot,
  recoveryCommitment,
  recoveryPublicKeys,
} from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FIRST_DELAY_MS } from '../devices/queue';
import { memberPublicKey } from '../member-keys';
import { MemoryFile } from '../test-support/devices';
import { FakeServer } from '../test-support/fake-server';
import { clock, type PhraseDevice, phraseDevice } from '../test-support/phrase';
import { settle } from '../test-support/siblings';
import { PhraseQueue } from './queue';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const ENTROPY = new Uint8Array(16).fill(5);
const KEYS = recoveryPublicKeys(ENTROPY);
const server = (name: string) => new FakeServer(`https://${name}.example.com`);

/** The servers the snapshot stored on `at` lists, opened as a recovering device would. */
function listed(at: FakeServer, member = 1) {
  const wire = at.phrase.phraseOf(member).snapshot;
  const boxKey = deriveRecoveryBoxKey(ENTROPY);
  const snapshot = wire === null ? undefined : openSnapshot(boxKey, at.fingerprint, wire);
  return snapshot?.servers.map((s) => s.origin);
}

/** `device` joins `at`, and the phrase hears the list changed. */
async function join(device: PhraseDevice, at: FakeServer) {
  const keyId = at.devices.enroll(memberPublicKey(device.seed, at.fingerprint), 1);
  const { origin, fingerprint, key, name } = at;
  await device.registry.save({ origin, fingerprint, key, name, addedAt: 5, keyId });
  await device.servers.serversChanged();
}

describe('snapshots', () => {
  it('are written on every server when keys are trusted, and again when the list changes', async () => {
    const amigos = server('amigos');
    const games = server('games');
    const device = await phraseDevice([amigos, games], [amigos]);
    await device.trust.adoptOwn(KEYS);
    await settle();
    expect(listed(amigos)).toEqual([amigos.origin]);
    await join(device, games);
    expect(listed(amigos)).toEqual([amigos.origin, games.origin]);
    expect(listed(games)).toEqual([amigos.origin, games.origin]);
  });

  it('are not written again for the same list, nor for a device that trusts no keys', async () => {
    const amigos = server('amigos');
    const games = server('games');
    const device = await phraseDevice([amigos, games], [amigos]);
    await join(device, games);
    expect(listed(amigos)).toBeUndefined();
    await device.trust.adoptOwn(KEYS);
    await settle();
    const puts = () =>
      amigos.received.devices.filter((r) => (r as { url: string }).url.endsWith('/snapshot'))
        .length;
    const before = puts();
    await device.servers.serversChanged();
    expect(puts()).toBe(before);
  });

  it('are sealed so that only the phrase opens them, for one server each', async () => {
    const amigos = server('amigos');
    const games = server('games');
    const device = await phraseDevice([amigos, games], [amigos, games]);
    await device.trust.adoptOwn(KEYS);
    await settle();
    const wire = amigos.phrase.phraseOf(1).snapshot ?? '';
    const other = deriveRecoveryBoxKey(new Uint8Array(16).fill(6));
    expect(openSnapshot(other, amigos.fingerprint, wire)).toBeUndefined();
    expect(openSnapshot(deriveRecoveryBoxKey(ENTROPY), games.fingerprint, wire)).toBeUndefined();
  });
});

describe('a server joined later', () => {
  it('gets the trusted commitment when it has no phrase', async () => {
    const amigos = server('amigos');
    const later = server('later');
    const device = await phraseDevice([amigos, later], [amigos]);
    await device.trust.adoptOwn(KEYS);
    await settle();
    await join(device, later);
    expect(later.phrase.phraseOf(1).commitment).toBe(
      recoveryCommitment(later.fingerprint, KEYS.key),
    );
  });

  it('is left alone when a phrase is in effect or a change waits there', async () => {
    const amigos = server('amigos');
    const later = server('later');
    const device = await phraseDevice([amigos, later], [amigos]);
    await device.trust.adoptOwn(KEYS);
    later.phrase.members.set(1, { commitment: 'x'.repeat(43), pending: null, snapshot: null });
    await join(device, later);
    expect(later.phrase.phraseOf(1).commitment).toBe('x'.repeat(43));
  });
});

describe('the retry queue', () => {
  it('tries again with backoff, and drops a commitment of keys no longer trusted', async () => {
    const amigos = server('amigos');
    const device = await phraseDevice([amigos], [amigos]);
    amigos.answers.discovery = () => Promise.reject(new Error('offline'));
    await device.trust.adoptOwn(KEYS);
    await settle();
    const outcomes = await device.servers.commitAll(KEYS, device.stepUp.confirmed());
    expect(outcomes).toEqual([{ name: amigos.name, outcome: 'queued' }]);
    expect(device.queue.list()).toMatchObject([
      { kind: 'snapshot' },
      { kind: 'commit', attempts: 1 },
    ]);
    await settle(FIRST_DELAY_MS);
    expect(device.queue.list().every((task) => task.attempts === 2)).toBe(true);
    await device.trust.adoptOwn(recoveryPublicKeys(new Uint8Array(16).fill(9)));
    delete amigos.answers.discovery;
    await settle(2 * FIRST_DELAY_MS);
    expect(device.queue.list()).toEqual([]);
    expect(amigos.phrase.seen).not.toContain(recoveryCommitment(amigos.fingerprint, KEYS.key));
  });

  it('survives a restart; a damaged file is set aside', async () => {
    const file = new MemoryFile();
    const options = {
      storage: file,
      clock,
      deliver: vi.fn(() => Promise.resolve('done' as const)),
      onChange: vi.fn(),
    };
    const queue = await PhraseQueue.open(options);
    const task = {
      origin: 'https://amigos.example.com',
      fingerprint: server('amigos').fingerprint,
      name: 'Os Amigos',
    };
    await queue.add({ kind: 'commit', ...task, keys: KEYS });
    await queue.add({ kind: 'commit', ...task, keys: null });
    expect((await PhraseQueue.open(options)).list()).toMatchObject([{ keys: null, attempts: 1 }]);
    file.text = '{ not json';
    expect((await PhraseQueue.open(options)).list()).toEqual([]);
    expect(file.asides).toHaveLength(1);
  });
});

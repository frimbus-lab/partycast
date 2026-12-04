// The phrase across servers when they do not take it: a server forgotten takes its tasks
// with it, approvals and cancellations count only the servers that answered, a commitment
// a server joined later did not take waits in the queue, and a task for keys this device
// no longer trusts, or a snapshot when it trusts none, is moot.

import { recoveryCommitment, recoveryPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memberPublicKey } from '../member-keys';
import type { ApiRequest } from '../servers/network';
import { FakeServer } from '../test-support/fake-server';
import { phraseDevice } from '../test-support/phrase';
import { settle } from '../test-support/siblings';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const KEYS = recoveryPublicKeys(new Uint8Array(16).fill(5));
const OTHER = recoveryPublicKeys(new Uint8Array(16).fill(6));
const server = (name: string) => new FakeServer(`https://${name}.example.com`);
const offline = () => Promise.reject(new Error('offline'));

/** A task for `at`, as the queue would hand it over. */
const taskOf = (at: FakeServer) => ({
  ...{ origin: at.origin, fingerprint: at.fingerprint, name: at.name },
  ...{ attempts: 1, nextAt: 0 },
});

describe('a server forgotten', () => {
  it('takes what waited for it out of the queue', async () => {
    const amigos = server('amigos');
    const device = await phraseDevice([amigos], [amigos]);
    amigos.answers.discovery = offline;
    await device.trust.adoptOwn(KEYS);
    await settle();
    expect(device.queue.list().length).toBeGreaterThan(0);
    await device.registry.remove(amigos.origin);
    await device.servers.serversChanged();
    expect(device.queue.list()).toEqual([]);
  });
});

describe('approving and cancelling where a server does not answer', () => {
  it('counts no server', async () => {
    const amigos = server('amigos');
    const device = await phraseDevice([amigos], [amigos]);
    amigos.answers.discovery = offline;
    const origins = new Set([amigos.origin]);
    expect(await device.servers.approveAll(KEYS, device.stepUp.confirmed(), origins)).toBe(0);
    expect(await device.servers.cancelAll(origins)).toBe(0);
  });
});

describe('a server joined later that does not take the commitment', () => {
  it('queues it, and it arrives on a later try', async () => {
    const amigos = server('amigos');
    const later = server('later');
    const device = await phraseDevice([amigos, later], [amigos]);
    await device.trust.adoptOwn(KEYS);
    await settle();
    const refuse = (request: unknown) => (request as ApiRequest).method === 'PUT';
    later.answers.devices = (normal) =>
      refuse(later.received.devices.at(-1)) ? offline() : Promise.resolve(normal);
    const keyId = later.devices.enroll(memberPublicKey(device.seed, later.fingerprint), 1);
    const { origin, fingerprint, key, name } = later;
    await device.registry.save({ origin, fingerprint, key, name, addedAt: 3, keyId });
    await device.servers.serversChanged();
    expect(device.queue.list()).toContainEqual(
      expect.objectContaining({ kind: 'commit', origin, keys: KEYS }),
    );
    delete later.answers.devices;
    expect(await device.servers.deliver({ kind: 'commit', ...taskOf(later), keys: KEYS })).toBe(
      'done',
    );
    expect(later.phrase.phraseOf(1).commitment).toBe(recoveryCommitment(fingerprint, KEYS.key));
  });
});

describe('a task that is moot', () => {
  it('is done without a request: keys no longer trusted, or a snapshot of no keys', async () => {
    const amigos = server('amigos');
    const device = await phraseDevice([amigos], [amigos]);
    await device.trust.adoptOwn(OTHER);
    await settle();
    const sent = amigos.received.devices.length;
    const task = taskOf(amigos);
    expect(await device.servers.deliver({ kind: 'commit', ...task, keys: KEYS })).toBe('done');
    expect(await device.servers.deliver({ kind: 'commit', ...task, keys: null })).toBe('done');
    await device.trust.adoptOwn(null);
    await settle();
    const removed = amigos.received.devices.length;
    expect(removed).toBe(sent);
    expect(await device.servers.deliver({ kind: 'snapshot', ...task })).toBe('done');
    expect(amigos.received.devices.length).toBe(removed);
  });

  it('is not a removal while the device trusts no keys, which is delivered', async () => {
    const amigos = server('amigos');
    const device = await phraseDevice([amigos], [amigos]);
    const commitment = recoveryCommitment(amigos.fingerprint, KEYS.key);
    amigos.phrase.members.set(1, { commitment, pending: null, snapshot: null });
    const task = taskOf(amigos);
    expect(await device.servers.deliver({ kind: 'commit', ...task, keys: null })).toBe('done');
    expect(amigos.phrase.phraseOf(1).pending?.action).toBe('remove');
  });
});

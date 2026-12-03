// The phrase's edges: no server yet, servers that cannot be reached or are not PartyCast,
// a phrase only pending where it is replaced, a damaged file, a state that cannot be read.

import { recoveryPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MemoryFile } from '../test-support/devices';
import { FakeServer } from '../test-support/fake-server';
import { clock, phraseDevice, writer } from '../test-support/phrase';
import { pinAddress } from './address';
import { stateOn } from './on-server';
import { ServerStates } from './states';
import { RecoveryTrust } from './trust';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const offline = () => Promise.reject(new Error('offline'));

describe('making a phrase before joining any server', () => {
  it('keeps the keys for servers joined later, asking no question', async () => {
    const device = await phraseDevice([], []);
    device.screens.respond = writer();
    expect(await device.flows.create()).toBe('done');
    expect(device.asked).toEqual([]);
    expect(device.trust.trusted).not.toBeNull();
    expect(device.screens.views.at(-1)).toEqual({ screen: 'done', servers: [], replaced: false });
  });
});

describe('recovering by an address that does not lead to a server', () => {
  it('says the server does not answer, or is not PartyCast, and sends nothing else', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const fresh = await phraseDevice([amigos], []);
    const replies = [
      {
        action: 'recover',
        words: [...Array(11).fill('abandon'), 'about'],
        address: amigos.origin,
        signOut: true,
      },
    ] as const;
    let left = 2;
    fresh.screens.respond = () => (left-- > 0 ? replies[0] : { action: 'cancel' });
    amigos.answers.discovery = offline;
    expect(await fresh.flows.recover()).toBe('cancelled');
    const problems = fresh.screens.views.flatMap((v) => (v.screen === 'enter' ? [v.problem] : []));
    expect(problems).toEqual([
      null,
      { kind: 'server', reason: 'unreachable' },
      { kind: 'server', reason: 'unreachable' },
    ]);
    expect(amigos.received.challenge).toEqual([]);
  });

  it('refuses a discovery document that is not PartyCast, or whose key is not its fingerprint', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const confirm = vi.fn(() => Promise.resolve(true));
    const pin = pinAddress({ network: amigos, registry: { get: () => undefined }, confirm });
    amigos.answers.discovery = () => Promise.resolve({ status: 200, body: { hello: 1 } });
    expect(await pin('amigos.example.com')).toEqual({ ok: false, reason: 'not_partycast' });
    amigos.answers.discovery = (normal) =>
      Promise.resolve({
        ...normal,
        body: {
          ...(normal.body as object),
          server: {
            ...(normal.body as { server: object }).server,
            fingerprint: 'pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          },
        },
      });
    expect(await pin('amigos.example.com')).toEqual({ ok: false, reason: 'fingerprint_mismatch' });
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('replacing with the current phrase where it is only pending', () => {
  it('sends the new one the ordinary way there, which waits', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const games = new FakeServer('https://games.example.com');
    const device = await phraseDevice([amigos, games], [amigos, games]);
    device.screens.respond = writer();
    await device.flows.create();
    const old = [...device.screens.words];
    games.phrase.phraseOf(1).commitment = null;
    device.screens.respond = writer({
      intro: () => ({ action: 'current' }),
      enter: () => ({ action: 'words', words: old }),
    });
    expect(await device.flows.create()).toBe('done');
    expect(device.screens.views.at(-1)).toMatchObject({
      servers: [
        { name: amigos.name, outcome: 'set' },
        { name: games.name, outcome: 'set' },
      ],
    });
  });
});

describe('a server whose state cannot be read', () => {
  it('reads as unknown, or queued when a change waits for it', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const device = await phraseDevice([amigos], [amigos]);
    amigos.answers.discovery = offline;
    let queued = false;
    const states = new ServerStates({
      read: (entry) => stateOn(device, entry),
      clock,
      queued: () => queued,
    });
    const entries = device.registry.list();
    expect((await states.list(entries))[0]?.phrase).toEqual({ state: 'unknown' });
    queued = true;
    expect((await states.list(entries))[0]?.phrase).toEqual({ state: 'queued' });
    expect(states.roles()).toEqual([]);
  });
});

describe('a damaged trust file', () => {
  it('is set aside, keeping the keys the device trusts', async () => {
    const device = await phraseDevice([], []);
    await device.trust.adoptOwn(recoveryPublicKeys(new Uint8Array(16).fill(8)));
    const file = new MemoryFile('{ damaged');
    const trust = await RecoveryTrust.open({
      storage: file,
      directory: device.directory,
      clock,
      verify: () => false,
      trusted: () => Promise.resolve(),
      changed: vi.fn(),
    });
    expect(trust.pending).toBeNull();
    expect(trust.trusted).toEqual(device.trust.trusted);
    expect(file.asides).toHaveLength(1);
  });
});

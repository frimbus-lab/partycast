import { randomBytes } from 'node:crypto';

import { siblingPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MemoryFile } from '../test-support/devices';
import { FakeServer } from '../test-support/fake-server';
import { pngHeader } from '../test-support/pictures';
import { link, receive, type SiblingDevice, settle, siblingDevice } from '../test-support/siblings';
import { MAX_SIBLING_PICTURE } from './messages';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const AMIGOS = 'https://amigos.example.com';
const GAMES = 'https://games.example.com';

async function pair({ bOnGames = false } = {}) {
  const amigos = new FakeServer(AMIGOS);
  const games = new FakeServer(GAMES);
  const world = [amigos, games];
  const a = await siblingDevice(world, world);
  const b = await siblingDevice(world, bOnGames ? world : [amigos]);
  await link([a, b]);
  return { a, b, amigos, games };
}

const quiet = () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
};

async function sendAndReceive(to: SiblingDevice, server: FakeServer) {
  await settle();
  await receive(to, server);
}

describe('sharing a server, at its edges', () => {
  it('learns its own key id there when the registry lacks it', async () => {
    const { a, b, amigos } = await pair();
    await a.registry.patch(GAMES, { keyId: undefined });
    expect(await a.sync.shareServer(GAMES)).toBe('shared');
    expect(a.registry.get(GAMES)?.keyId).toBeDefined();
    await sendAndReceive(b, amigos);
    expect(b.registry.get(GAMES)).toBeDefined();
  });

  it('sends nothing when the server will not make the invitation', async () => {
    quiet();
    const { a, games } = await pair();
    games.answers.devices = async (normal) =>
      normal.status === 201 ? { status: 403, body: { error: 'forbidden', message: '' } } : normal;
    expect(await a.sync.shareServer(GAMES)).toBe('nothing');
    expect(a.outbox.list()).toEqual([]);
  });
});

describe('redeeming an invitation, at its edges', () => {
  async function invited(prepare: (b: SiblingDevice, games: FakeServer) => Promise<void> | void) {
    const setup = await pair();
    await prepare(setup.b, setup.games);
    await setup.a.sync.shareServer(GAMES);
    await sendAndReceive(setup.b, setup.amigos);
    return setup;
  }

  it('keeps a server without devices as unsupported', async () => {
    const { b } = await invited((_, games) => {
      games.devicesFeature = false;
    });
    expect(b.sync.notices()).toMatchObject([{ status: 'unsupported' }]);
  });

  it('keeps a pin conflict, and a refused invitation as failed', async () => {
    const { b } = await invited(async (device) => {
      const other = new FakeServer(GAMES);
      const { origin, fingerprint, key, name } = other;
      await device.registry.save({ origin, fingerprint, key, name, addedAt: 9 });
    });
    expect(b.sync.notices()).toMatchObject([{ status: 'pinConflict' }]);
    const refusing = await pair();
    await refusing.a.sync.shareServer(GAMES);
    refusing.games.answers.session = async () => ({
      status: 403,
      body: { error: 'invitation_invalid', message: '' },
    });
    await sendAndReceive(refusing.b, refusing.amigos);
    expect(refusing.b.sync.notices()).toMatchObject([{ status: 'failed' }]);
    expect(refusing.b.registry.get(GAMES)).toBeUndefined();
  });

  it('joins with an invitation the server takes, and uses it up', async () => {
    const { b, games } = await invited(() => undefined);
    expect(b.registry.get(GAMES)).toBeDefined();
    expect(games.linking.invitations.size).toBe(1);
    expect([...games.linking.invitations.values()]).toMatchObject([{ used: true }]);
  });

  it('says invalid for a notice that is not an invitation', async () => {
    const { b } = await pair();
    const { fingerprint } = new FakeServer(GAMES);
    await b.notices.addLeft(
      { from: b.self.deviceId, origin: GAMES, fingerprint, name: 'G', at: 1 },
      1,
    );
    const [notice] = b.sync.notices();
    expect(await b.sync.retry(notice?.kind === 'left' ? notice.ref : '')).toBe('invalid');
    expect(b.sync.notices()).toHaveLength(1);
  });
});

describe('receiving, at its edges', () => {
  const inboxRequests = (server: FakeServer) =>
    server.received.devices.filter((r) => String((r as { url: string }).url).includes('inbox'));

  it('reads nothing on a server it has not joined, or that lacks inbox', async () => {
    const { b, amigos } = await pair();
    b.sync.inbox('https://nowhere.example.com');
    amigos.inboxFeature = false;
    await receive(b, amigos);
    expect(inboxRequests(amigos)).toEqual([]);
  });

  it('reads nothing on a server it is signed out of', async () => {
    const { b, amigos } = await pair();
    await receive(b, amigos);
    const before = inboxRequests(amigos).length;
    expect(before).toBeGreaterThan(0);
    await b.registry.patch(AMIGOS, { signedOut: true });
    await receive(b, amigos);
    expect(inboxRequests(amigos)).toHaveLength(before);
  });

  it('carries on when the list fails or a message cannot be applied', async () => {
    quiet();
    const { a, b, amigos } = await pair();
    amigos.answers.devices = async (normal) =>
      normal.body === undefined || Array.isArray(normal.body)
        ? { status: 500, body: { error: 'internal', message: '' } }
        : normal;
    await receive(b, amigos);
    delete amigos.answers.devices;
    const keys = siblingPublicKeys(randomBytes(32));
    await a.sync.recoveryChanged({ key: keys.signKey, boxKey: keys.boxKey });
    await settle();
    const file = b.files.get('devices.json') ?? new MemoryFile();
    file.failWrites = true;
    await receive(b, amigos);
    expect(b.directory.recovery).toBeUndefined();
    expect(amigos.inbox.waiting.get(b.registry.get(AMIGOS)?.keyId ?? -1)).toEqual([]);
  });

  it('ignores news of servers it has not joined and of devices it does not know', async () => {
    const { a, b, amigos } = await pair();
    const stranger = siblingPublicKeys(randomBytes(32)).deviceId;
    const { fingerprint } = new FakeServer('https://elsewhere.example.com');
    await a.sender.send({ type: 'serverLeft', body: { fingerprint } });
    await a.sender.send({ type: 'deviceKey', body: { fingerprint, keyId: 3 } });
    await a.sync.renamed(stranger, 'Ghost');
    await a.sender.send({ type: 'deviceRevoked', body: { deviceId: stranger, revokedAt: 1 } });
    const self = { ...b.self, label: null, linkedBy: null, linkedAt: 1, keys: {} };
    await a.sync.linked(self);
    await sendAndReceive(b, amigos);
    expect(b.sync.notices()).toEqual([]);
    expect(b.directory.siblings).toHaveLength(1);
    expect(b.directory.find(stranger)).toBeUndefined();
  });

  it('ignores an older rename and a revocation from before the device was linked', async () => {
    const { a, b, amigos } = await pair();
    await a.sync.renamed(a.self.deviceId, 'New');
    await sendAndReceive(b, amigos);
    vi.setSystemTime(Date.now() - 10_000);
    await a.sync.renamed(a.self.deviceId, 'Old');
    await a.sender.send({
      type: 'deviceRevoked',
      body: { deviceId: a.self.deviceId, revokedAt: 0 },
    });
    vi.setSystemTime(Date.now() + 10_000);
    await sendAndReceive(b, amigos);
    expect(b.directory.find(a.self.deviceId)?.label).toBe('New');
    expect(b.directory.signKeyOf(a.self.deviceId)).toBe(a.self.signKey);
  });
});

describe('the profile, at its edges', () => {
  it('sends no picture too large, and nothing again for a change that changed nothing', async () => {
    const { a, amigos } = await pair();
    await a.profile.handlers.setPicture(pngHeader(512, 512, MAX_SIBLING_PICTURE));
    await a.sync.profileChanged({ picture: true });
    await a.sync.profileChanged({ picture: false });
    await settle();
    expect(amigos.inbox.posted).toHaveLength(1);
  });

  it('applies a picture whatever order its parts come in, but not one that does not match', async () => {
    const { a, b, amigos } = await pair();
    const picture = pngHeader(512, 512, 30_000);
    await a.profile.handlers.setPicture(picture);
    await a.sync.profileChanged({ picture: true });
    await settle();
    const key = b.registry.get(AMIGOS)?.keyId ?? -1;
    amigos.inbox.waiting.set(key, [...(amigos.inbox.waiting.get(key) ?? [])].reverse());
    await receive(b, amigos);
    expect(b.profile.picture).toBe(a.profile.picture);
    const digest = 'b'.repeat(64);
    const data = Buffer.from(picture.subarray(0, 100)).toString('base64url');
    await a.sender.send({ type: 'picturePart', body: { digest, size: 100, offset: 0, data } });
    await sendAndReceive(b, amigos);
    expect(b.profile.picture).toBe(a.profile.picture);
  });
});

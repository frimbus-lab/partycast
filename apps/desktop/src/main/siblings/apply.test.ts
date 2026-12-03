import { randomBytes } from 'node:crypto';

import { siblingPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FIRST_DELAY_MS } from '../devices/queue';
import { memberPublicKey } from '../member-keys';
import { FakeServer } from '../test-support/fake-server';
import { pngHeader } from '../test-support/pictures';
import { link, receive, type SiblingDevice, settle, siblingDevice } from '../test-support/siblings';
import { PICTURE_PART } from './messages';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const AMIGOS = 'https://amigos.example.com';
const GAMES = 'https://games.example.com';

/** Devices a and b, linked, both on amigos; a also on games, b only if `bOnGames`. */
async function pair({ bOnGames = false } = {}) {
  const amigos = new FakeServer(AMIGOS);
  const games = new FakeServer(GAMES);
  const world = [amigos, games];
  const a = await siblingDevice(world, world);
  const b = await siblingDevice(world, bOnGames ? world : [amigos]);
  await link([a, b]);
  return { a, b, amigos, games };
}

const siblingIn = (device: SiblingDevice, other: SiblingDevice) =>
  device.directory.siblings.find((s) => s.deviceId === other.self.deviceId);

describe('serverJoined', () => {
  it('has the sibling join the server, which tells back its key id', async () => {
    const { a, b, amigos, games } = await pair();
    expect(await a.sync.shareServer(GAMES)).toBe('shared');
    expect(a.asked).toEqual([{ action: 'shareServer', server: games.name, devices: [null] }]);
    await settle();
    await receive(b, amigos);
    expect(b.registry.get(GAMES)).toMatchObject({ fingerprint: games.fingerprint });
    expect(b.registry.get(GAMES)?.keyId).toBeDefined();
    expect(siblingIn(b, a)?.keyIds[GAMES]).toBe(a.registry.get(GAMES)?.keyId);
    expect(b.changed).toHaveBeenCalled();
    await settle();
    await receive(a, amigos);
    expect(siblingIn(a, b)?.keyIds[GAMES]).toBe(b.registry.get(GAMES)?.keyId);
    expect(b.sync.notices()).toEqual([]);
  });

  it('asks nothing and invites nobody when every sibling is there, or none can be reached', async () => {
    const { a } = await pair({ bOnGames: true });
    expect(await a.sync.shareServer(GAMES)).toBe('nothing');
    expect(await a.sync.shareServer('https://nowhere.example.com')).toBe('nothing');
    expect(a.asked).toEqual([]);
  });

  it('signs nothing when the person declines', async () => {
    const { a, games } = await pair();
    a.confirm.answer = false;
    expect(await a.sync.shareServer(GAMES)).toBe('declined');
    expect(games.linking.invitations.size).toBe(0);
  });

  it('keeps an invitation for an unreachable server and redeems it once it answers', async () => {
    const { a, b, amigos, games } = await pair();
    await a.sync.shareServer(GAMES);
    await settle();
    games.answers.discovery = () => Promise.reject(new Error('offline'));
    await receive(b, amigos);
    expect(b.registry.get(GAMES)).toBeUndefined();
    expect(b.sync.notices()).toMatchObject([
      { kind: 'invitation', server: { origin: GAMES, name: games.name }, status: 'unreachable' },
    ]);
    const kept = b.files.get('sibling-notices.json')?.text ?? '';
    const [code] = games.linking.invitations.keys();
    expect(kept).not.toContain(code);
    delete games.answers.discovery;
    await settle(FIRST_DELAY_MS);
    await receive(b, amigos);
    expect(b.registry.get(GAMES)).toBeDefined();
    expect(b.sync.notices()).toEqual([]);
  });

  it('keeps key_in_use for the person to retry, and an expired invitation as expired', async () => {
    const { a, b, amigos, games } = await pair();
    games.devices.enroll(memberPublicKey(b.seed, games.fingerprint), 9);
    await a.sync.shareServer(GAMES);
    await settle();
    await receive(b, amigos);
    const [notice] = b.sync.notices();
    expect(notice).toMatchObject({ kind: 'invitation', status: 'keyInUse' });
    const ref = notice?.kind === 'invitation' ? notice.ref : '';
    games.devices.remove(memberPublicKey(b.seed, games.fingerprint));
    vi.setSystemTime(Date.now() + 2 * 86_400_000);
    expect(await b.sync.retry(ref)).toBe('expired');
    expect(b.sync.notices()).toMatchObject([{ status: 'expired' }]);
    expect(await b.sync.retry(ref)).toBe('invalid');
    expect(await b.sync.dismiss(ref)).toBe(true);
    expect(await b.sync.dismiss(ref)).toBe(false);
  });

  it('retries key_in_use when the person asks, and joins', async () => {
    const { a, b, amigos, games } = await pair();
    games.devices.enroll(memberPublicKey(b.seed, games.fingerprint), 9);
    await a.sync.shareServer(GAMES);
    await settle();
    await receive(b, amigos);
    const [notice] = b.sync.notices();
    games.devices.remove(memberPublicKey(b.seed, games.fingerprint));
    expect(await b.sync.retry(notice?.kind === 'invitation' ? notice.ref : '')).toBe('joined');
    expect(b.registry.get(GAMES)).toBeDefined();
  });

  it('answers with its key id when already a member', async () => {
    const { a, b, amigos } = await pair({ bOnGames: true });
    await a.directory.setKeyId(b.self.deviceId, GAMES, undefined);
    await b.directory.setKeyId(a.self.deviceId, GAMES, undefined);
    expect(await a.sync.shareServer(GAMES)).toBe('shared');
    await settle();
    await receive(b, amigos);
    expect(siblingIn(b, a)?.keyIds[GAMES]).toBe(a.registry.get(GAMES)?.keyId);
    await settle();
    await receive(a, amigos);
    expect(siblingIn(a, b)?.keyIds[GAMES]).toBe(b.registry.get(GAMES)?.keyId);
  });
});

describe('the other message types', () => {
  it('serverLeft: the sibling keeps the server and shows a notice', async () => {
    const { a, b, amigos } = await pair({ bOnGames: true });
    await a.sync.left({ fingerprint: (await gamesOf(b)).fingerprint });
    await settle();
    await receive(b, amigos);
    expect(b.registry.get(GAMES)).toBeDefined();
    expect(siblingIn(b, a)?.keyIds[GAMES]).toBeUndefined();
    expect(b.sync.notices()).toMatchObject([{ kind: 'left', server: { origin: GAMES } }]);
  });

  it('deviceRenamed: the directory follows, the newest name winning', async () => {
    const { a, b, amigos } = await pair();
    await a.sync.renamed(b.self.deviceId, 'Laptop');
    await a.sync.renamed(a.self.deviceId, 'Desktop');
    await settle();
    await receive(b, amigos);
    expect(b.directory.self.label).toBe('Laptop');
    expect(siblingIn(b, a)?.label).toBe('Desktop');
  });

  it('deviceLinked: a device linked elsewhere becomes a sibling, unless revoked after', async () => {
    const { a, b, amigos } = await pair();
    const c = siblingPublicKeys(randomBytes(32));
    const device = (linkedAt: number) => ({
      ...c,
      label: 'Phone',
      linkedBy: a.self.deviceId,
      linkedAt,
      keys: { [amigos.fingerprint]: 42 },
    });
    await a.sync.linked(device(10));
    await settle();
    await receive(b, amigos);
    expect(b.directory.find(c.deviceId)).toMatchObject({
      label: 'Phone',
      keyIds: { [AMIGOS]: 42 },
    });
    await b.directory.revoke(c.deviceId, 20);
    await a.sync.linked(device(15));
    await settle();
    await receive(b, amigos);
    expect(b.directory.signKeyOf(c.deviceId)).toBeUndefined();
    await a.sync.linked(device(30));
    await settle();
    await receive(b, amigos);
    expect(b.directory.signKeyOf(c.deviceId)).toBe(c.signKey);
  });

  it('deviceRevoked: a sibling is no longer accepted, nor sealed to', async () => {
    const { a, b, amigos } = await pair();
    const c = await siblingDevice([amigos], [amigos]);
    await link([a, b, c]);
    await a.sync.revoked(c.self.deviceId);
    await settle();
    await receive(b, amigos);
    expect(b.directory.signKeyOf(c.self.deviceId)).toBeUndefined();
    expect(b.directory.current.map((s) => s.deviceId)).toEqual([a.self.deviceId]);
    expect(amigos.inbox.posted.filter((m) => m.toKey === c.registry.get(AMIGOS)?.keyId)).toEqual(
      [],
    );
  });

  it('deviceRevoked naming this device: it checks with each server, as a 4009 would', async () => {
    const { a, b, amigos, games } = await pair({ bOnGames: true });
    const key = memberPublicKey(b.seed, games.fingerprint);
    games.devices.revoked.set(key, { id: 2, member: 1 });
    games.devices.remove(key);
    const revokedAt = Math.floor(Date.now() / 1000);
    const body = { deviceId: b.self.deviceId, revokedAt };
    await a.sender.send({ type: 'deviceRevoked', body }, [b.self.deviceId]);
    await settle();
    await receive(b, amigos);
    expect(b.registry.get(GAMES)?.signedOut).toBe(true);
    expect(b.registry.get(AMIGOS)?.signedOut).toBeUndefined();
  });

  it('profile: the nickname and a picture in parts, through the profile rules', async () => {
    const { a, b, amigos } = await pair();
    const picture = pngHeader(512, 512, 3 * PICTURE_PART);
    await a.profile.handlers.setNickname('Ana');
    await a.profile.handlers.setPicture(picture);
    await a.sync.profileChanged({ picture: true });
    await settle();
    await receive(b, amigos);
    expect(b.profile.nickname).toBe('Ana');
    expect(b.profile.picture).toBe(a.profile.picture);
    await a.profile.handlers.removePicture();
    await a.sync.profileChanged({ picture: false });
    await settle();
    await receive(b, amigos);
    expect(b.profile.picture).toBeNull();
  });

  it('recovery: a pending change until this device trusts it (identity §16.2)', async () => {
    const { a, b, amigos } = await pair();
    const keys = siblingPublicKeys(randomBytes(32));
    await a.sync.recoveryChanged({ key: keys.signKey, boxKey: keys.boxKey });
    await settle();
    await receive(b, amigos);
    expect(b.trust.pending).toMatchObject({ keys: { key: keys.signKey, boxKey: keys.boxKey } });
    expect(b.directory.recovery).toBeUndefined();
  });
});

async function gamesOf(device: SiblingDevice) {
  const entry = device.registry.get(GAMES);
  if (!entry) {
    throw new Error('not on games');
  }
  return entry;
}

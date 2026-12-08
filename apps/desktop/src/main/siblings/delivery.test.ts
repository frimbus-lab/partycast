import { randomBytes } from 'node:crypto';

import {
  deriveSiblingBoxKey,
  openSiblingMessage,
  SiblingError,
  siblingPublicKeys,
} from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FIRST_DELAY_MS } from '../devices/queue';
import { memberPublicKey } from '../member-keys';
import { sealSibling } from '../sibling-keys';
import { MemoryFile } from '../test-support/devices';
import { FakeServer } from '../test-support/fake-server';
import { link, receive, type SiblingDevice, settle, siblingDevice } from '../test-support/siblings';
import { MAX_FULL } from './outbox';
import { MIN_ROUND_MS } from './receiver';
import { SeenIds } from './seen';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const RECOVERY = (() => {
  const keys = siblingPublicKeys(randomBytes(32));
  return { key: keys.signKey, boxKey: keys.boxKey };
})();

async function pair(onB?: (servers: FakeServer[]) => FakeServer[]) {
  const servers = [
    new FakeServer('https://amigos.example.com'),
    new FakeServer('https://games.example.com'),
  ];
  const a = await siblingDevice(servers, servers);
  const b = await siblingDevice(servers, onB ? onB(servers) : servers);
  await link([a, b]);
  return { servers, a, b, amigos: servers[0] as FakeServer, games: servers[1] as FakeServer };
}

const keyId = (device: SiblingDevice, server: FakeServer) =>
  device.registry.get(server.origin)?.keyId ?? -1;
const waiting = (server: FakeServer, device: SiblingDevice) =>
  server.inbox.waiting.get(keyId(device, server)) ?? [];

/** A payload as a sibling builds it, with `fields` changed. */
function payload(from: SiblingDevice, to: SiblingDevice, server: FakeServer, fields = {}) {
  const body = {
    v: 1,
    id: randomBytes(16).toString('base64url'),
    server: server.fingerprint,
    from: from.self.deviceId,
    to: to.self.deviceId,
    sentAt: Math.floor(Date.now() / 1000),
    type: 'recovery',
    body: { recovery: RECOVERY },
    ...fields,
  };
  return new TextEncoder().encode(JSON.stringify(body));
}

function sealedBy(seed: Uint8Array, to: SiblingDevice, server: FakeServer, bytes: Uint8Array) {
  return sealSibling(seed, {
    recipient: to.self.boxKey,
    server: server.fingerprint,
    payload: bytes,
  });
}

describe('sending a sibling message', () => {
  it('posts it on every server both devices share, and the recipient takes it once', async () => {
    const { a, b, amigos, games } = await pair();
    await a.sync.recoveryChanged(RECOVERY);
    await settle();
    expect(waiting(amigos, b)).toHaveLength(1);
    expect(waiting(games, b)).toHaveLength(1);
    expect(amigos.inbox.posted[0]?.fromKey).toBe(keyId(a, amigos));
    await receive(b, amigos);
    expect(b.trust.pending?.keys).toEqual(RECOVERY);
    await b.trust.decline();
    await receive(b, games);
    expect(b.trust.pending).toBeNull();
    expect(waiting(amigos, b)).toEqual([]);
    expect(waiting(games, b)).toEqual([]);
  });

  it('posts only where both have a key, and not to a revoked sibling', async () => {
    const { a, b, amigos, games } = await pair((servers) => servers.slice(0, 1));
    await a.sync.recoveryChanged(RECOVERY);
    await settle();
    expect(amigos.inbox.posted).toHaveLength(1);
    expect(games.inbox.posted).toEqual([]);
    await a.directory.revoke(b.self.deviceId, 1);
    await a.sync.recoveryChanged(null);
    await settle();
    expect(amigos.inbox.posted).toHaveLength(1);
  });

  it('keeps what a server could not take, and posts it later with backoff', async () => {
    const { a, b, amigos } = await pair();
    const normal = amigos.answers.discovery;
    amigos.answers.discovery = () => Promise.reject(new Error('offline'));
    await a.sync.recoveryChanged(RECOVERY);
    await settle();
    expect(a.outbox.list()).toMatchObject([{ origin: amigos.origin, attempts: 1 }]);
    expect(a.sync.notices()).toEqual([{ kind: 'undelivered', device: null, messages: 1 }]);
    await settle(FIRST_DELAY_MS - 1);
    expect(a.outbox.list()).toMatchObject([{ attempts: 1 }]);
    await settle(1);
    expect(a.outbox.list()).toMatchObject([{ attempts: 2 }]);
    if (normal) {
      amigos.answers.discovery = normal;
    } else {
      delete amigos.answers.discovery;
    }
    await settle(2 * FIRST_DELAY_MS);
    expect(a.outbox.list()).toEqual([]);
    expect(waiting(amigos, b)).toHaveLength(1);
  });

  it('posts at once when the server signals, rather than waiting its turn', async () => {
    const { a, amigos } = await pair();
    amigos.answers.devices = () => Promise.resolve({ status: 503, body: undefined });
    await a.sync.recoveryChanged(RECOVERY);
    await settle();
    delete amigos.answers.devices;
    a.sync.inbox(amigos.origin);
    await settle();
    expect(a.outbox.list().filter((p) => p.origin === amigos.origin)).toEqual([]);
  });

  it('gives up on a full inbox after a few tries, and on a recipient gone at once', async () => {
    const { a, b, amigos, games } = await pair();
    for (let i = 0; i < 200; i += 1) {
      amigos.inbox.inject(keyId(b, amigos), { sealed: 'AAAA' });
    }
    games.devices.remove(memberPublicKey(b.seed, games.fingerprint));
    await a.sync.recoveryChanged(RECOVERY);
    await settle();
    expect(a.outbox.list()).toMatchObject([{ origin: amigos.origin, full: 1 }]);
    await settle(60 * 60_000 * MAX_FULL);
    expect(a.outbox.list()).toEqual([]);
  });

  it('forgets what waits for a sibling once it is revoked', async () => {
    const { a, b, amigos } = await pair();
    amigos.answers.discovery = () => Promise.reject(new Error('offline'));
    await a.sync.recoveryChanged(RECOVERY);
    await settle();
    expect(a.outbox.list().length).toBeGreaterThan(0);
    await a.sync.revoked(b.self.deviceId);
    expect(a.outbox.list()).toEqual([]);
  });
});

describe('receiving a sibling message', () => {
  async function applied(b: SiblingDevice, server: FakeServer, sealed: string) {
    server.inbox.inject(keyId(b, server), { sealed });
    await receive(b, server);
    expect(waiting(server, b)).toEqual([]);
    // A sibling's recovery keys wait to be trusted (identity §16.2): what arrived is pending.
    return b.trust.pending?.keys ?? undefined;
  }

  it('acts on a message that passes every check', async () => {
    const { a, b, amigos } = await pair();
    expect(await applied(b, amigos, sealedBy(a.seed, b, amigos, payload(a, b, amigos)))).toEqual(
      RECOVERY,
    );
  });

  it('drops, and deletes, what does not open or is not of the shape', async () => {
    const { a, b, amigos } = await pair();
    expect(await applied(b, amigos, 'AAAA')).toBeUndefined();
    expect(await applied(b, amigos, '!!!')).toBeUndefined();
    const v2 = sealedBy(a.seed, b, amigos, payload(a, b, amigos, { v: 2 }));
    expect(await applied(b, amigos, v2)).toBeUndefined();
    const sealedForGames = sealSibling(a.seed, {
      recipient: b.self.boxKey,
      server: 'pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      payload: payload(a, b, amigos),
    });
    expect(await applied(b, amigos, sealedForGames)).toBeUndefined();
  });

  it('drops a sender not in the directory, and a signature not by the sender', async () => {
    const { a, b, amigos } = await pair();
    const stranger = new Uint8Array(randomBytes(32));
    const unknown = { from: siblingPublicKeys(stranger).deviceId };
    const fromStranger = sealedBy(stranger, b, amigos, payload(a, b, amigos, unknown));
    expect(await applied(b, amigos, fromStranger)).toBeUndefined();
    const forged = sealedBy(stranger, b, amigos, payload(a, b, amigos));
    expect(await applied(b, amigos, forged)).toBeUndefined();
  });

  it('drops a message for another server or another device', async () => {
    const { a, b, amigos, games } = await pair();
    const elsewhere = payload(a, b, amigos, { server: games.fingerprint });
    expect(await applied(b, amigos, sealedBy(a.seed, b, amigos, elsewhere))).toBeUndefined();
    const other = payload(a, b, amigos, { to: a.self.deviceId });
    expect(await applied(b, amigos, sealedBy(a.seed, b, amigos, other))).toBeUndefined();
  });

  it('drops a replay, also after a restart, and a message outside the window', async () => {
    const { a, b, amigos } = await pair();
    const bytes = payload(a, b, amigos);
    const once = sealedBy(a.seed, b, amigos, bytes);
    await applied(b, amigos, once);
    await b.trust.decline();
    expect(await applied(b, amigos, once)).toBeUndefined();
    const { id } = JSON.parse(new TextDecoder().decode(bytes)) as { id: string };
    const reopened = await SeenIds.open(b.files.get('sibling-seen.json') ?? new MemoryFile());
    expect(reopened.has(id)).toBe(true);
    const old = payload(a, b, amigos, { sentAt: Math.floor(Date.now() / 1000) - 31 * 86_400 });
    expect(await applied(b, amigos, sealedBy(a.seed, b, amigos, old))).toBeUndefined();
    const future = payload(a, b, amigos, { sentAt: Math.floor(Date.now() / 1000) + 2 * 86_400 });
    expect(await applied(b, amigos, sealedBy(a.seed, b, amigos, future))).toBeUndefined();
  });

  it('drops a message from a sibling once it is known revoked', async () => {
    const { a, b, amigos } = await pair();
    await b.directory.revoke(a.self.deviceId, 1);
    expect(
      await applied(b, amigos, sealedBy(a.seed, b, amigos, payload(a, b, amigos))),
    ).toBeUndefined();
  });

  it('ignores an unknown type or a malformed body, and deletes it', async () => {
    const { a, b, amigos } = await pair();
    const unknown = payload(a, b, amigos, { type: 'later', body: {} });
    expect(await applied(b, amigos, sealedBy(a.seed, b, amigos, unknown))).toBeUndefined();
    const bad = payload(a, b, amigos, { body: { recovery: { key: 'x' } } });
    expect(await applied(b, amigos, sealedBy(a.seed, b, amigos, bad))).toBeUndefined();
  });
});

describe('a hostile server', () => {
  it('cannot replay, reorder or inject a message into effect, nor make a round loop', async () => {
    const { a, b, amigos } = await pair();
    await a.sync.recoveryChanged(RECOVERY);
    await a.sync.recoveryChanged(null);
    await settle();
    const posted = amigos.inbox.posted.filter((m) => m.toKey === keyId(b, amigos));
    expect(posted).toHaveLength(2);
    // Reordered: the removal first, then the older keys, then both again.
    amigos.inbox.waiting.set(
      keyId(b, amigos),
      [posted[1], posted[0], posted[1], posted[0]].map((m, index) => ({
        ...(m as (typeof posted)[number]),
        id: 100 + index,
      })),
    );
    amigos.inbox.inject(keyId(b, amigos), { sealed: randomBytes(300).toString('base64url') });
    await receive(b, amigos);
    expect(b.trust.pending?.keys).toEqual(RECOVERY);
    expect(waiting(amigos, b)).toEqual([]);
  });

  it('gets one round per interval however often it signals, and no more when deletes fail', async () => {
    const { b, amigos } = await pair();
    amigos.inbox.inject(keyId(b, amigos), { sealed: 'AAAA' });
    amigos.inbox.refuseDeletes = true;
    const lists = () =>
      amigos.received.devices.filter(
        (r) =>
          (r as { method: string; url: string }).method === 'GET' &&
          (r as { url: string }).url.endsWith('/me/inbox'),
      ).length;
    for (let i = 0; i < 50; i += 1) {
      b.sync.inbox(amigos.origin);
    }
    await settle();
    expect(lists()).toBe(1);
    await settle(MIN_ROUND_MS);
    expect(lists()).toBe(2);
    await settle(10 * MIN_ROUND_MS);
    expect(lists()).toBe(2);
  });

  it('seals a message so only its recipient opens it, with nothing of it in the clear', async () => {
    const { a, b, amigos } = await pair();
    await a.sync.recoveryChanged(RECOVERY);
    await settle();
    const sealed = waiting(amigos, b)[0]?.sealed ?? '';
    const text = Buffer.from(sealed, 'base64url').toString('latin1');
    expect(text).not.toContain(a.self.deviceId);
    expect(text).not.toContain(RECOVERY.key);
    const open = (seed: Uint8Array) =>
      openSiblingMessage(
        {
          boxKey: deriveSiblingBoxKey(seed),
          deviceId: b.self.deviceId,
          server: amigos.fingerprint,
        },
        sealed,
        (id) => (id === a.self.deviceId ? a.self.signKey : undefined),
        () => false,
      );
    expect(open(b.seed).body).toEqual({ recovery: RECOVERY });
    expect(() => open(randomBytes(32))).toThrow(SiblingError);
  });
});

import { describe, expect, it, vi } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { NOW, serviceFor } from '../test-support/service';
import { formatInvitation } from './invitation';

const ORIGIN = 'https://amigos.example.com';
const setUp = () => serviceFor(new FakeServer(ORIGIN));
/** The same origin's link with another server's fingerprint, as after a domain takeover. */
const takeoverLink = (code = 'welcome') =>
  formatInvitation({ origin: ORIGIN, code, fingerprint: new FakeServer(ORIGIN).fingerprint });

describe('ServerService.inspect', () => {
  it('describes the server behind a link without signing in', async () => {
    const { server, service, link } = await setUp();
    expect(await service.inspect(link)).toEqual({
      ok: true,
      value: {
        origin: ORIGIN,
        fingerprint: server.fingerprint,
        name: server.name,
        joined: false,
        pinnedFingerprint: null,
      },
    });
    expect(server.received.challenge).toEqual([]);
  });

  it('accepts app links', async () => {
    const { service, link } = await setUp();
    const appLink = link.replace('https://', 'partycast://');
    expect(await service.inspect(appLink)).toMatchObject({ ok: true, value: { origin: ORIGIN } });
  });

  it('says whether this device has joined', async () => {
    const { server, service, link } = await setUp();
    await service.join(link, 'Ana');
    expect(await service.inspect(link)).toMatchObject({
      ok: true,
      value: { joined: true, pinnedFingerprint: server.fingerprint },
    });
  });

  it('shows the pinned fingerprint when the server key has changed', async () => {
    const { server, storage, service, link } = await setUp();
    await service.join(link, 'Ana');
    const replaced = await serviceFor(new FakeServer(ORIGIN), storage);
    expect(await replaced.service.inspect(replaced.link)).toMatchObject({
      ok: true,
      value: {
        fingerprint: replaced.server.fingerprint,
        joined: false,
        pinnedFingerprint: server.fingerprint,
      },
    });
  });

  it('refuses a malformed link before any request', async () => {
    const { server, service } = await setUp();
    expect(await service.inspect('https://amigos.example.com/i/x')).toEqual({
      ok: false,
      reason: 'invalid_link',
    });
    expect(server.received.discovery).toEqual([]);
  });

  it('passes on a pin failure', async () => {
    const { service } = await setUp();
    expect(await service.inspect(takeoverLink('x'))).toEqual({
      ok: false,
      reason: 'fingerprint_mismatch',
    });
  });

  it('contacts servers at most ten times a minute', async () => {
    const { server, service, link } = await setUp();
    const results = [];
    for (let call = 0; call < 11; call += 1) {
      results.push((await service.inspect(link)).ok);
    }
    expect(results).toEqual([...Array(10).fill(true), false]);
    expect(await service.inspect(link)).toEqual({ ok: false, reason: 'rate_limited' });
    expect(server.received.discovery).toHaveLength(10);
  });
});

describe('ServerService.join', () => {
  it('asks the user about a link the renderer supplied, then saves and allows the server', async () => {
    const { server, storage, registry, allowlist, confirm, service, link } = await setUp();
    const result = await service.join(link, 'Ana');
    const summary = {
      origin: ORIGIN,
      fingerprint: server.fingerprint,
      name: server.name,
      addedAt: NOW,
    };
    expect(confirm.asked).toEqual([
      { name: server.name, origin: ORIGIN, fingerprint: server.fingerprint, repin: false },
    ]);
    expect(result).toMatchObject({
      ok: true,
      value: { server: summary, member: { nickname: 'Ana' } },
    });
    expect(allowlist.allows(`${ORIGIN}/api/v1/me`)).toBe(true);
    expect(registry.get(ORIGIN)).toEqual({ ...summary, key: server.key });
    expect(storage.writes).toHaveLength(1);
    expect(service.list()).toEqual([summary]);
  });

  it('joins a link the operating system delivered without asking', async () => {
    const { confirm, opened, service, link } = await setUp();
    opened.add(link);
    expect(await service.join(link.replace('https://', 'partycast://'), 'Ana')).toMatchObject({
      ok: true,
    });
    expect(confirm.asked).toEqual([]);
  });

  it('signs nothing, saves nothing and allows nothing when the user declines', async () => {
    const { server, storage, allowlist, confirm, service, link } = await setUp();
    confirm.answer = false;
    expect(await service.join(link, 'Ana')).toEqual({ ok: false, reason: 'cancelled' });
    expect(server.received.challenge).toEqual([]);
    expect(storage.writes).toEqual([]);
    expect(allowlist.allows(`${ORIGIN}/api/v1/me`)).toBe(false);
  });

  it('asks nothing before a pin failure', async () => {
    const { confirm, service } = await setUp();
    expect(await service.join(takeoverLink('x'), 'Ana')).toEqual({
      ok: false,
      reason: 'fingerprint_mismatch',
    });
    expect(confirm.asked).toEqual([]);
  });

  it('signs a member in again with a used invitation, without asking or resetting addedAt', async () => {
    const { server, service, registry, confirm, link } = await setUp();
    await service.join(link, 'Ana');
    expect(server.invitations.size).toBe(0);
    const joined = registry.get(ORIGIN);
    await registry.save({ ...(joined ?? never()), addedAt: 42 });
    expect(await service.join(link, 'Ana')).toMatchObject({
      ok: true,
      value: { server: { addedAt: 42 } },
    });
    expect(registry.get(ORIGIN)?.addedAt).toBe(42);
    expect(confirm.asked).toHaveLength(1);
  });

  it('refuses to re-pin an origin to another fingerprint, before any request', async () => {
    const { server, storage, service, link } = await setUp();
    await service.join(link, 'Ana');
    const takeover = await serviceFor(new FakeServer(ORIGIN), storage);
    takeover.opened.add(takeover.link);
    expect(await takeover.service.join(takeover.link, 'Ana')).toEqual({
      ok: false,
      reason: 'pin_conflict',
    });
    expect(takeover.server.received.discovery).toEqual([]);
    expect(takeover.registry.get(ORIGIN)?.fingerprint).toBe(server.fingerprint);
  });

  it('saves and allows nothing when the server refuses', async () => {
    const { service, storage, allowlist, link } = await setUp();
    const used = link.replace('/i/welcome', '/i/used');
    expect(await service.join(used, 'Ana')).toEqual({ ok: false, reason: 'invitation_invalid' });
    expect(storage.writes).toEqual([]);
    expect(allowlist.allows(`${ORIGIN}/api/v1/me`)).toBe(false);
  });

  it('allows nothing when the registry cannot be saved', async () => {
    const { service, storage, allowlist, link } = await setUp();
    storage.failWrites = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await service.join(link, 'Ana')).toEqual({ ok: false, reason: 'unexpected' });
    expect(allowlist.allows(`${ORIGIN}/api/v1/me`)).toBe(false);
    expect(service.list()).toEqual([]);
  });

  it('refuses a malformed link', async () => {
    const { service } = await setUp();
    expect(await service.join('partycast://', 'Ana')).toEqual({
      ok: false,
      reason: 'invalid_link',
    });
  });
});

describe('ServerService.probe', () => {
  it('reports the versions of a joined server without signing in', async () => {
    const { server, service, link } = await setUp();
    await service.join(link, 'Ana');
    const challenges = server.received.challenge.length;
    expect(await service.probe(ORIGIN)).toEqual({
      ok: true,
      value: {
        softwareVersion: expect.any(String),
        protocol: { min: 1, max: 1 },
        media: expect.any(Array),
      },
    });
    expect(server.received.challenge).toHaveLength(challenges);
  });

  it('tells a server down behind its proxy from one that cannot be reached', async () => {
    const { server, service, link } = await setUp();
    await service.join(link, 'Ana');
    server.answers.discovery = async () => ({ status: 502, body: undefined });
    expect(await service.probe(ORIGIN)).toEqual({ ok: false, reason: 'server_down' });
    server.answers.discovery = () => Promise.reject(new TypeError('fetch failed'));
    expect(await service.probe(ORIGIN)).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('refuses a server this device has not joined, before any request', async () => {
    const { server, service } = await setUp();
    expect(await service.probe(ORIGIN)).toEqual({ ok: false, reason: 'not_joined' });
    expect(server.received.discovery).toEqual([]);
  });
});

describe('ServerService.signIn', () => {
  it('signs in to a joined server with its pinned fingerprint', async () => {
    const { server, service, link } = await setUp();
    await service.join(link, 'Ana');
    const result = await service.signIn(ORIGIN);
    expect(result).toMatchObject({ ok: true, value: { server: { origin: ORIGIN } } });
    expect(server.received.session.at(-1)).not.toHaveProperty('join');
  });

  it('hands over and allows the LiveKit URL the server gives, as long as it gives one', async () => {
    const { server, service, link, allowlist } = await setUp();
    let livekitUrl: string | undefined = 'wss://lk.example.com';
    server.answers.discovery = async (normal) => ({
      ...normal,
      body: { ...(normal.body as object), media: { features: ['voice'], livekitUrl } },
    });
    expect(await service.join(link, 'Ana')).toMatchObject({
      ok: true,
      value: { media: ['voice'], livekitUrl: 'wss://lk.example.com/' },
    });
    expect(allowlist.allows('wss://lk.example.com/rtc')).toBe(true);
    livekitUrl = undefined;
    const signedIn = await service.signIn(ORIGIN);
    expect(signedIn.ok && signedIn.value).not.toHaveProperty('livekitUrl');
    expect(allowlist.allows('wss://lk.example.com/rtc')).toBe(false);
  });

  it('refuses a server this device has not joined', async () => {
    const { server, service } = await setUp();
    expect(await service.signIn(ORIGIN)).toEqual({ ok: false, reason: 'not_joined' });
    expect(server.received.discovery).toEqual([]);
  });

  it('stops if the server key has changed since joining', async () => {
    const { storage, link, service } = await setUp();
    await service.join(link, 'Ana');
    const replaced = await serviceFor(new FakeServer(ORIGIN), storage);
    expect(await replaced.service.signIn(ORIGIN)).toEqual({
      ok: false,
      reason: 'fingerprint_mismatch',
    });
  });
});

describe('ServerService.forget', () => {
  it('forgets a server once the user confirms, so a new fingerprint can be joined', async () => {
    const { server, storage, allowlist, confirm, service, link } = await setUp();
    await service.join(link, 'Ana');
    expect(await service.forget(ORIGIN)).toEqual({ ok: true, value: null });
    expect(confirm.asked.at(-1)).toEqual({
      server: expect.objectContaining({ origin: ORIGIN, fingerprint: server.fingerprint }),
      presented: null,
    });
    expect(service.list()).toEqual([]);
    expect(allowlist.allows(`${ORIGIN}/api/v1/me`)).toBe(false);
    const takeover = await serviceFor(new FakeServer(ORIGIN), storage);
    expect(await takeover.service.join(takeover.link, 'Ana')).toMatchObject({ ok: true });
  });

  it('names the new fingerprint a reinstalled server presented, then always asks to re-pin', async () => {
    const { confirm, opened, service, link, reinstall } = await setUp();
    await service.join(link, 'Ana');
    const reinstalled = new FakeServer(ORIGIN);
    reinstall(reinstalled);
    const newLink = formatInvitation({
      origin: ORIGIN,
      code: 'again',
      fingerprint: reinstalled.fingerprint,
    });
    expect(await service.inspect(newLink)).toMatchObject({ ok: true, value: { joined: false } });
    expect(await service.forget(ORIGIN)).toEqual({ ok: true, value: null });
    expect(confirm.asked.at(-1)).toMatchObject({ presented: reinstalled.fingerprint });
    // Even a link the operating system delivered needs a yes for the new key.
    opened.add(newLink);
    reinstalled.invitations.add('again');
    confirm.answer = false;
    expect(await service.join(newLink, 'Ana')).toEqual({ ok: false, reason: 'cancelled' });
    expect(confirm.asked.at(-1)).toMatchObject({
      fingerprint: reinstalled.fingerprint,
      repin: true,
    });
    confirm.answer = true;
    expect(await service.join(newLink, 'Ana')).toMatchObject({ ok: true });
    expect(await service.forget(ORIGIN)).toMatchObject({ ok: true });
    expect(confirm.asked.at(-1)).toMatchObject({ presented: null });
  });

  it('keeps the server when the user declines', async () => {
    const { allowlist, confirm, service, link } = await setUp();
    await service.join(link, 'Ana');
    confirm.answer = false;
    expect(await service.forget(ORIGIN)).toEqual({ ok: false, reason: 'cancelled' });
    expect(service.list()).toHaveLength(1);
    expect(allowlist.allows(`${ORIGIN}/api/v1/me`)).toBe(true);
  });

  it('asks nothing about a server this device has not joined', async () => {
    const { confirm, service } = await setUp();
    expect(await service.forget(ORIGIN)).toEqual({ ok: false, reason: 'not_joined' });
    expect(confirm.asked).toEqual([]);
  });

  it('keeps the server allowed when the registry cannot be saved', async () => {
    const { storage, allowlist, service, link } = await setUp();
    await service.join(link, 'Ana');
    storage.failWrites = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await service.forget(ORIGIN)).toEqual({ ok: false, reason: 'unexpected' });
    expect(service.list()).toHaveLength(1);
    expect(allowlist.allows(`${ORIGIN}/api/v1/me`)).toBe(true);
  });
});

function never(): never {
  throw new Error('unreachable');
}

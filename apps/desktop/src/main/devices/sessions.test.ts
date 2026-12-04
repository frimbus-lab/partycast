import { randomBytes } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { signMemberContext } from '../member-keys';
import { ServerRegistry } from '../servers/registry';
import { FakeServer } from '../test-support/fake-server';
import { MemoryStorage } from '../test-support/servers';
import { DeviceSessions } from './sessions';

const ORIGIN = 'https://amigos.example.com';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

async function setUp() {
  const server = new FakeServer(ORIGIN);
  const seed = randomBytes(32);
  const sign = (context: Parameters<typeof signMemberContext>[1]) =>
    signMemberContext(seed, context);
  server.devices.enroll(sign({ ...fakeContext(server) }).key, 1);
  const registry = await ServerRegistry.load(new MemoryStorage());
  const { origin, fingerprint, key, name } = server;
  await registry.save({ origin, fingerprint, key, name, addedAt: 0 });
  const onRevoked = vi.fn();
  const now = () => Math.floor(Date.now() / 1000);
  const sessions = new DeviceSessions({ network: server, sign, registry, now, onRevoked });
  return { server, sessions, registry, onRevoked };
}

/** Any valid context for `server`: only its fingerprint picks the key. */
function fakeContext(server: FakeServer) {
  const nonce = Buffer.alloc(32).toString('base64url');
  return {
    origin: server.origin,
    server: server.fingerprint,
    serverNonce: nonce,
    clientNonce: nonce,
    issuedAt: 0,
  };
}

describe('DeviceSessions', () => {
  it('signs in once and keeps the session until shortly before it expires', async () => {
    const { server, sessions } = await setUp();
    const first = await sessions.session(server);
    expect(first).toMatchObject({ ok: true, value: { serverKey: server.key, devices: true } });
    expect((await sessions.session(server)).ok).toBe(true);
    expect(server.received.session).toHaveLength(1);
    vi.setSystemTime(Date.now() + 86_400_000);
    await sessions.session(server);
    expect(server.received.session).toHaveLength(2);
  });

  it('uses a session obtained elsewhere without signing in again', async () => {
    const { server, sessions } = await setUp();
    const own = await sessions.signIn(server);
    const token = own.ok ? own.value.token : '';
    sessions.forget(server.origin);
    const { key, name } = server;
    const features = { devices: true, pairing: false, inbox: true, recovery: false };
    const probe = { softwareVersion: '0.0.0', protocol: { min: 1, max: 1 }, media: false };
    const discovered = { name, key, probe, ...features };
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    sessions.adopt(server.origin, {
      server: discovered,
      session: { token, expiresAt, member: { role: 'member' } },
    } as never);
    const used = await sessions.run(server, async (session) => ({ ok: true, value: session }));
    expect(used).toMatchObject({ ok: true, value: { token, serverKey: key, inbox: true } });
    expect(server.received.session).toHaveLength(1);
  });

  /** What the server service's sign-in hands over: the server as discovered, and a session. */
  function obtained(server: FakeServer, token: string) {
    const { key, name } = server;
    const features = { devices: true, pairing: false, inbox: true, recovery: false };
    const probe = { softwareVersion: '0.0.0', protocol: { min: 1, max: 1 }, media: false };
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const session = { token, expiresAt, member: { role: 'member' } };
    return { server: { name, key, probe, ...features }, session } as never;
  }

  it('waits for a sign-in the server service started, and uses its session', async () => {
    const { server, sessions } = await setUp();
    let finish: () => void = () => undefined;
    const signingIn = new Promise<void>((resolve) => {
      finish = resolve;
    });
    sessions.expect(server.origin, signingIn);
    const asked = sessions.session(server);
    sessions.adopt(server.origin, obtained(server, 'from-the-window'));
    finish();
    expect(await asked).toMatchObject({ ok: true, value: { token: 'from-the-window' } });
    expect(server.received.session).toHaveLength(0);
  });

  it('signs in itself when the sign-in it waited for failed', async () => {
    const { server, sessions } = await setUp();
    sessions.expect(server.origin, Promise.reject(new Error('offline')));
    expect((await sessions.session(server)).ok).toBe(true);
    expect(server.received.session).toHaveLength(1);
    // Nothing is expected any more: the next call does not wait.
    sessions.forget(server.origin);
    expect((await sessions.session(server)).ok).toBe(true);
    expect(server.received.session).toHaveLength(2);
  });

  it('signs in again once when the server rejects the token', async () => {
    const { server, sessions } = await setUp();
    await sessions.session(server);
    const tokens: string[] = [];
    const result = await sessions.run(server, async (session) => {
      tokens.push(session.token);
      return tokens.length === 1
        ? { ok: false as const, reason: 'unauthorized' as const }
        : { ok: true as const, value: 'ok' };
    });
    expect(result).toEqual({ ok: true, value: 'ok' });
    expect(new Set(tokens).size).toBe(2);
  });

  it('passes on any other failure without signing in again', async () => {
    const { server, sessions } = await setUp();
    const result = await sessions.run(server, async () => ({
      ok: false as const,
      reason: 'forbidden' as const,
    }));
    expect(result).toEqual({ ok: false, reason: 'forbidden' });
    expect(server.received.session).toHaveLength(1);
    server.answers.discovery = () => Promise.reject(new Error('offline'));
    sessions.forget(ORIGIN);
    expect(await sessions.run(server, async () => ({ ok: true as const, value: 1 }))).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });

  it('marks a server that revoked this device signed out, and says so', async () => {
    const { server, sessions, registry, onRevoked } = await setUp();
    server.answers.session = async () => ({
      status: 403,
      body: { error: 'device_revoked', message: 'revoked' },
    });
    expect(await sessions.signIn(server)).toEqual({ ok: false, reason: 'device_revoked' });
    expect(registry.get(ORIGIN)?.signedOut).toBe(true);
    expect(onRevoked).toHaveBeenCalledWith(ORIGIN);
  });

  it('still says so when the registry cannot be saved', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { sessions, onRevoked } = await setUp();
    const failing = new DeviceSessions({
      network: new FakeServer(ORIGIN),
      sign: () => ({ key: '', signature: '' }),
      registry: { patch: () => Promise.reject(new Error('disk full')) },
      now: () => 0,
      onRevoked,
    });
    await failing.signedOut(ORIGIN);
    expect(error).toHaveBeenCalled();
    expect(onRevoked).toHaveBeenCalledWith(ORIGIN);
    expect(sessions).toBeDefined();
  });
});

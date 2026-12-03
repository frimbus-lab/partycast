import { randomBytes } from 'node:crypto';

import { fc, test } from '@fast-check/vitest';
import { type AuthContext, signingKeyFromSeed } from '@partycast/identity';
import { arbitrary, build, wire } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { deviceSigner } from '../test-support/servers';
import { discover, type MemberSigner, signIn } from './sign-in';

const ORIGIN = 'https://amigos.example.com';
const JOIN = { invitation: 'welcome', nickname: 'Ana' };

/** A device: the real member-key signer over a random seed, counting its signatures. */
function device() {
  const signer = deviceSigner();
  const signed: AuthContext[] = [];
  const sign: MemberSigner = (context) => {
    signed.push(context);
    return signer(context);
  };
  return { sign, signed };
}

const pinOf = (server: FakeServer) => ({ origin: server.origin, fingerprint: server.fingerprint });

describe('signIn: happy path', () => {
  it('joins with an invitation, then signs in again without one', async () => {
    const server = new FakeServer(ORIGIN);
    const { sign } = device();
    const joined = await signIn(server, pinOf(server), sign, { join: JOIN });
    expect(joined).toMatchObject({
      ok: true,
      value: {
        server: { name: server.name, key: server.key },
        session: { member: { nickname: 'Ana' } },
      },
    });
    expect(await signIn(server, pinOf(server), sign)).toMatchObject({ ok: true });
    expect(server.received.session[1]).not.toHaveProperty('join');
  });

  it('sends a fresh 32-byte client nonce with every challenge', async () => {
    const server = new FakeServer(ORIGIN);
    const { sign } = device();
    await signIn(server, pinOf(server), sign, { join: JOIN });
    await signIn(server, pinOf(server), sign);
    const nonces = server.received.challenge.map(
      (body) => (body as { clientNonce: string }).clientNonce,
    );
    expect(new Set(nonces).size).toBe(2);
    for (const nonce of nonces) {
      expect(Buffer.from(nonce, 'base64url')).toHaveLength(32);
    }
  });

  it('signs for the pinned origin and fingerprint', async () => {
    const server = new FakeServer(ORIGIN);
    const { sign, signed } = device();
    await signIn(server, pinOf(server), sign, { join: JOIN });
    expect(signed).toEqual([
      expect.objectContaining({ origin: ORIGIN, server: server.fingerprint }),
    ]);
  });

  test.prop([wire.arbitrary('Discovery')])(
    'tolerates whatever else a newer server sends',
    async (extra) => {
      const server = new FakeServer(ORIGIN);
      server.answers.discovery = async (normal) => ({
        ...normal,
        body: { ...extra, ...(normal.body as object), access: extra.access },
      });
      expect(await discover(server, pinOf(server))).toMatchObject({ ok: true });
    },
  );
});

describe('signIn: never signs for a server that fails its pin', () => {
  it('stops when the fingerprint differs from the pin', async () => {
    const server = new FakeServer(ORIGIN);
    const other = new FakeServer(ORIGIN);
    const { sign, signed } = device();
    const result = await signIn(server, pinOf(other), sign, { join: JOIN });
    expect(result).toEqual({ ok: false, reason: 'fingerprint_mismatch' });
    expect(signed).toEqual([]);
    expect(server.received.challenge).toEqual([]);
  });

  it('stops when the key does not hash to the advertised fingerprint', async () => {
    const server = new FakeServer(ORIGIN);
    const other = new FakeServer(ORIGIN);
    server.answers.discovery = async (normal) => {
      const body = normal.body as { server: object };
      return { ...normal, body: { ...body, server: { ...body.server, key: other.key } } };
    };
    const { sign, signed } = device();
    expect(await signIn(server, pinOf(server), sign)).toEqual({
      ok: false,
      reason: 'fingerprint_mismatch',
    });
    expect(signed).toEqual([]);
  });

  it.each([
    [
      'an impostor without the key',
      (server: FakeServer) => {
        server.proofKey = signingKeyFromSeed(randomBytes(32));
      },
    ],
    [
      'a host relaying another origin',
      (server: FakeServer) => {
        server.configuredOrigin = 'https://relay.example.com';
      },
    ],
    [
      'a recorded proof',
      (server: FakeServer) => {
        server.answers.challenge = async (normal) => ({
          ...normal,
          body: { ...(normal.body as object), proof: build('Challenge').proof },
        });
      },
    ],
  ])('stops when the proof comes from %s', async (_, tamper) => {
    const server = new FakeServer(ORIGIN);
    tamper(server);
    const { sign, signed } = device();
    expect(await signIn(server, pinOf(server), sign, { join: JOIN })).toEqual({
      ok: false,
      reason: 'proof_invalid',
    });
    expect(signed).toEqual([]);
    expect(server.received.session).toEqual([]);
  });
});

describe('signIn: failures', () => {
  test.prop([fc.integer({ min: 2, max: 2 ** 31 - 1 })])(
    'needs an app update for newer servers',
    async (min) => {
      const server = withProtocol(new FakeServer(ORIGIN), { min, max: min });
      expect(await signIn(server, pinOf(server), device().sign)).toEqual({
        ok: false,
        reason: 'incompatible',
        update: 'app',
      });
    },
  );

  it('needs a server update for older servers', async () => {
    const server = withProtocol(new FakeServer(ORIGIN), { min: 0, max: 0 });
    expect(await discover(server, pinOf(server))).toEqual({
      ok: false,
      reason: 'incompatible',
      update: 'server',
    });
  });

  it.each([
    { status: 404, body: build('ApiError', { error: 'not_found' }) },
    { status: 200, body: undefined },
    { status: 200, body: { protocol: { min: 1, max: 1 } } },
    { status: 302, body: undefined },
  ])('reports a server that is not PartyCast: %o', async (answer) => {
    const server = new FakeServer(ORIGIN);
    server.answers.discovery = async () => answer;
    expect(await discover(server, pinOf(server))).toEqual({ ok: false, reason: 'not_partycast' });
  });

  test.prop([
    fc.constantFrom('discovery', 'challenge', 'session'),
    fc.constantFrom('TimeoutError', 'TypeError'),
  ])('reports timeouts and network errors as unreachable', async (route, name) => {
    const server = new FakeServer(ORIGIN);
    server.answers[route] = () => Promise.reject(new DOMException('failed', name));
    expect(await signIn(server, pinOf(server), device().sign, { join: JOIN })).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });

  test.prop([
    fc.constantFrom('challenge', 'session'),
    arbitrary('ErrorCode'),
    fc.integer({ min: 400, max: 599 }),
  ])('passes on the server error code', async (route, error, status) => {
    const server = new FakeServer(ORIGIN);
    server.answers[route] = async () => ({ status, body: build('ApiError', { error }) });
    expect(await signIn(server, pinOf(server), device().sign, { join: JOIN })).toEqual({
      ok: false,
      reason: error,
    });
  });

  test.prop([wire.arbitrary('ApiError')])('reads unknown error codes as internal', async (body) => {
    const server = new FakeServer(ORIGIN);
    server.answers.session = async () => ({ status: 403, body });
    const result = await signIn(server, pinOf(server), device().sign, { join: JOIN });
    expect(result.ok).toBe(false);
    expect([body.error, 'internal']).toContain(!result.ok && result.reason);
    server.answers.session = async () => ({
      status: 403,
      body: { ...body, error: 'quota_exceeded' },
    });
    expect(await signIn(server, pinOf(server), device().sign, { join: JOIN })).toEqual({
      ok: false,
      reason: 'internal',
    });
  });

  it.each([
    { status: 500, body: undefined },
    { status: 200, body: { token: 'only a token' } },
    { status: 201, body: build('ApiError', { error: 'busy' }) },
  ])('reports an answer the protocol does not allow as unexpected: %o', async (answer) => {
    const server = new FakeServer(ORIGIN);
    server.answers.session = async () => answer;
    expect(await signIn(server, pinOf(server), device().sign, { join: JOIN })).toEqual({
      ok: false,
      reason: 'unexpected',
    });
  });

  test.prop([
    fc.constantFrom('discovery', 'challenge', 'session'),
    fc.constantFrom(502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530),
  ])('reports a proxy saying the server is down as server_down', async (route, status) => {
    const server = new FakeServer(ORIGIN);
    // A proxy's own error page: HTML, so not JSON.
    server.answers[route] = async () => ({ status, body: undefined });
    expect(await signIn(server, pinOf(server), device().sign, { join: JOIN })).toEqual({
      ok: false,
      reason: 'server_down',
    });
  });

  it('reports a malformed challenge as unexpected', async () => {
    const server = new FakeServer(ORIGIN);
    server.answers.challenge = async () => ({ status: 200, body: { serverNonce: 1 } });
    expect(await signIn(server, pinOf(server), device().sign)).toEqual({
      ok: false,
      reason: 'unexpected',
    });
  });

  it('passes on not_a_member and invitation_invalid from the real exchange', async () => {
    const server = new FakeServer(ORIGIN);
    expect(await signIn(server, pinOf(server), device().sign)).toEqual({
      ok: false,
      reason: 'not_a_member',
    });
    const bad = { ...JOIN, invitation: 'unknown' };
    expect(await signIn(server, pinOf(server), device().sign, { join: bad })).toEqual({
      ok: false,
      reason: 'invitation_invalid',
    });
  });
});

function withProtocol(server: FakeServer, protocol: { min: number; max: number }): FakeServer {
  server.answers.discovery = async (normal) => ({
    ...normal,
    body: { ...(normal.body as object), protocol },
  });
  return server;
}

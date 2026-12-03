import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import type { ApiRequest, JsonResponse, ServerNetwork } from '../servers/network';
import { FakeServer } from '../test-support/fake-server';
import { createDeviceInvitation, discoverRelay, INVITATION_LIFETIME_S, openSlot } from './wire';

const ORIGIN = 'https://a.example';

/** A network that answers every request with `answer`, recording what was sent. */
function answering(answer: JsonResponse | Error) {
  const sent: ApiRequest[] = [];
  const reply = () => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer));
  const network: ServerNetwork = {
    get: reply,
    post: reply,
    delete: reply,
    send: (request) => {
      sent.push(request);
      return reply();
    },
  };
  return { network, sent };
}

const session = { origin: ORIGIN, token: 'token' };

describe('openSlot', () => {
  it('reads the slot the server opened', async () => {
    const body = build('PairingSlotInfo', { slot: 'K7QM4XRT' });
    const { network, sent } = answering({ status: 201, body });
    expect(await openSlot(network, session)).toEqual({ ok: true, value: body });
    expect(sent[0]).toMatchObject({ method: 'POST', url: `${ORIGIN}/api/v1/pairing` });
  });

  it.each([
    [{ status: 201, body: build('PairingSlotInfo', { slot: 'k7qm4xrt' }) }, 'unexpected'],
    [{ status: 201, body: build('PairingSlotInfo', { expiresAt: -1 }) }, 'unexpected'],
    [{ status: 429, body: build('ApiError', { error: 'rate_limited' }) }, 'rate_limited'],
  ])('refuses an answer it cannot use: %j', async (answer, reason) => {
    expect(await openSlot(answering(answer).network, session)).toEqual({ ok: false, reason });
  });

  it('says when the server cannot be reached', async () => {
    const { network } = answering(new Error('offline'));
    expect(await openSlot(network, session)).toEqual({ ok: false, reason: 'unreachable' });
  });
});

describe('createDeviceInvitation', () => {
  it('asks for a day-long invitation with the proof, and reads its code', async () => {
    const body = build('CreatedDeviceInvitation', { code: 'ucq2fi5euwtkpkfjvkv2zlnov4' });
    const { network, sent } = answering({ status: 201, body });
    const created = await createDeviceInvitation(network, { ...session, proof: 'proof' });
    expect(created).toEqual({ ok: true, value: body.code });
    expect(sent[0]).toMatchObject({
      method: 'POST',
      url: `${ORIGIN}/api/v1/me/device-invitations`,
      proof: 'proof',
      body: { expiresIn: INVITATION_LIFETIME_S },
    });
  });

  it.each([
    [{ status: 201, body: build('CreatedDeviceInvitation', { code: 'UCQ2' }) }, 'unexpected'],
    [
      { status: 401, body: build('ApiError', { error: 'authentication_failed' }) },
      'authentication_failed',
    ],
  ])('refuses an answer it cannot use: %j', async (answer, reason) => {
    const { network } = answering(answer);
    expect(await createDeviceInvitation(network, { ...session, proof: 'p' })).toEqual({
      ok: false,
      reason,
    });
  });

  it('says when the server cannot be reached', async () => {
    const { network } = answering(new Error('offline'));
    expect(await createDeviceInvitation(network, { ...session, proof: 'p' })).toMatchObject({
      reason: 'unreachable',
    });
  });
});

describe('discoverRelay', () => {
  it('reads the relay’s name, fingerprint and whether it relays pairing', async () => {
    const server = new FakeServer(ORIGIN);
    expect(await discoverRelay(server, ORIGIN)).toEqual({
      ok: true,
      value: { name: server.name, fingerprint: server.fingerprint, pairing: true },
    });
  });

  it('refuses a document whose key does not match its fingerprint', async () => {
    const server = new FakeServer(ORIGIN);
    const other = new FakeServer(ORIGIN);
    server.answers.discovery = async (normal) => {
      const body = normal.body as { server: object };
      return { ...normal, body: { ...body, server: { ...body.server, key: other.key } } };
    };
    expect(await discoverRelay(server, ORIGIN)).toEqual({ ok: false, reason: 'not_partycast' });
  });

  it('refuses a relay without a protocol in common', async () => {
    const server = new FakeServer(ORIGIN);
    server.answers.discovery = async (normal) => ({
      ...normal,
      body: { ...(normal.body as object), protocol: { min: 2, max: 3 } },
    });
    expect(await discoverRelay(server, ORIGIN)).toEqual({
      ok: false,
      reason: 'incompatible',
      update: 'app',
    });
  });

  it('refuses what is not an origin, unasked', async () => {
    const { network } = answering(new Error('never'));
    expect(await discoverRelay(network, 'https://a.example/')).toEqual({
      ok: false,
      reason: 'invalid_link',
    });
  });

  it('says when the relay cannot be reached', async () => {
    const { network } = answering(new Error('offline'));
    expect(await discoverRelay(network, ORIGIN)).toEqual({ ok: false, reason: 'unreachable' });
  });
});

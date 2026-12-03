// Redeeming a device invitation that linking brought (joining §5): the server is pinned
// from the bundle, and nothing is asked.

import { describe, expect, it } from 'vitest';

import { createDeviceInvitation } from '../linking/wire';
import { FakeServer } from '../test-support/fake-server';
import { guestDevice, hostDevice } from '../test-support/linking';

const ORIGIN = 'https://amigos.example.com';

const pin = (server: FakeServer) => ({ origin: server.origin, fingerprint: server.fingerprint });

/** A device invitation the host made on `server`, and a new device to redeem it. */
async function invited(server: FakeServer) {
  const host = await hostDevice([server]);
  const guest = await guestDevice([server]);
  const grant = host.stepUp.confirmed();
  const session = await host.sessions.session(pin(server));
  if (!session.ok) {
    throw new Error('no session');
  }
  const proof = await grant.proof(
    { ...server, serverKey: session.value.serverKey },
    { action: 'deviceInvitation' },
  );
  const code = await createDeviceInvitation(host.network, {
    origin: ORIGIN,
    token: session.value.token,
    proof: proof.ok ? proof.value : '',
  });
  return { host, guest, code: code.ok ? code.value : '' };
}

describe('ServerService.enroll', () => {
  it('joins the member the invitation names, with its label, and saves the server', async () => {
    const server = new FakeServer(ORIGIN);
    const { guest, code } = await invited(server);
    const enrolled = await guest.service.enroll(pin(server), code, 'Laptop');
    expect(enrolled).toMatchObject({ ok: true, value: { member: { id: 1 } } });
    expect(server.received.session.at(-1)).toMatchObject({ enroll: { code }, label: 'Laptop' });
    expect(guest.registry.get(ORIGIN)).toMatchObject({ fingerprint: server.fingerprint });
  });

  it('sends no label for a device without a name, and uses the code once', async () => {
    const server = new FakeServer(ORIGIN);
    const { guest, code } = await invited(server);
    await guest.service.enroll(pin(server), code, null);
    expect(server.received.session.at(-1)).not.toHaveProperty('label');
    const other = await guestDevice([server]);
    expect(await other.service.enroll(pin(server), code, null)).toEqual({
      ok: false,
      reason: 'invitation_invalid',
    });
  });

  it('refuses an origin pinned to another fingerprint, unasked', async () => {
    const server = new FakeServer(ORIGIN);
    const { guest, code } = await invited(server);
    await guest.registry.save({
      ...pin(server),
      fingerprint: new FakeServer(ORIGIN).fingerprint,
      key: new FakeServer(ORIGIN).key,
      name: 'Old',
      addedAt: 0,
    });
    expect(await guest.service.enroll(pin(server), code, null)).toEqual({
      ok: false,
      reason: 'pin_conflict',
    });
    expect(server.received.session).toHaveLength(1);
  });

  it('refuses a server that predates devices before it signs anything', async () => {
    const server = new FakeServer(ORIGIN);
    const { guest, code } = await invited(server);
    server.devicesFeature = false;
    const before = server.received.session.length;
    expect(await guest.service.enroll(pin(server), code, null)).toEqual({
      ok: false,
      reason: 'feature_disabled',
    });
    expect(server.received.session).toHaveLength(before);
  });
});

// What the server service does for devices: it hands each new session on to learn this
// device's key id, and stops signing in to a server that revoked this device.

import { describe, expect, it, vi } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { serviceFor } from '../test-support/service';

const ORIGIN = 'https://amigos.example.com';

async function joined() {
  const context = await serviceFor(new FakeServer(ORIGIN));
  context.opened.add(context.link);
  const result = await context.service.join(context.link, 'Ana');
  if (!result.ok) {
    throw new Error(`could not join: ${result.reason}`);
  }
  return { ...context, token: result.value.token };
}

const revoked = async () => ({
  status: 403,
  body: { error: 'device_revoked', message: 'This device was signed out.' },
});

describe('ServerService and devices', () => {
  it('hands each session on a server with devices to learn the key id', async () => {
    const { service, signedIn, token } = await joined();
    expect(signedIn).toHaveBeenCalledWith(ORIGIN, token);
    const again = await service.signIn(ORIGIN);
    expect(signedIn).toHaveBeenLastCalledWith(ORIGIN, again.ok ? again.value.token : '');
  });

  it('hands nothing on from a server that predates devices', async () => {
    const { service, server, signedIn } = await joined();
    signedIn.mockClear();
    server.devicesFeature = false;
    expect((await service.signIn(ORIGIN)).ok).toBe(true);
    expect(signedIn).not.toHaveBeenCalled();
  });

  it('marks a server that refuses this device as signed out, and asks it no more', async () => {
    const { service, server, registry } = await joined();
    server.answers.session = revoked;
    expect(await service.signIn(ORIGIN)).toEqual({ ok: false, reason: 'device_revoked' });
    expect(registry.get(ORIGIN)?.signedOut).toBe(true);
    const challenges = server.received.challenge.length;
    expect(await service.signIn(ORIGIN)).toEqual({ ok: false, reason: 'device_revoked' });
    expect(server.received.challenge).toHaveLength(challenges);
    expect(service.list()).toHaveLength(1);
  });

  it('still answers when the sign-out cannot be saved', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service, server, storage } = await joined();
    server.answers.session = revoked;
    storage.failWrites = true;
    expect(await service.signIn(ORIGIN)).toEqual({ ok: false, reason: 'device_revoked' });
    expect(error).toHaveBeenCalled();
  });

  it('forgets a server without asking, for a device signed out of it', async () => {
    const { service, confirm, allowlist } = await joined();
    const asked = confirm.asked.length;
    expect(await service.remove(ORIGIN)).toEqual({ ok: true, value: null });
    expect(service.list()).toEqual([]);
    expect(confirm.asked).toHaveLength(asked);
    expect(allowlist.allows(ORIGIN)).toBe(false);
  });
});

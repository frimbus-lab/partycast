// One launch signs in once per server: when the window asks the server service for a
// session and the main process needs one for its own calls at the same moment, the main
// process waits for the window's sign-in and uses its session (`devices/sessions.ts`).
// Servers limit sign-ins per client address, so a second one would spend that budget.

import { describe, expect, it, vi } from 'vitest';

import { DeviceSessions } from '../devices/sessions';
import { MemoryFile } from '../test-support/devices';
import { FakeServer } from '../test-support/fake-server';
import { deviceSigner } from '../test-support/servers';
import { ScriptedConfirmations } from '../test-support/service';
import { NetworkAllowlist } from './allowlist';
import { RateLimit } from './rate-limit';
import { ServerRegistry } from './registry';
import { ServerService } from './service';

const ORIGIN = 'https://amigos.example.com';

/** The server service and the device sessions wired as `start-servers.ts` wires them. */
async function setUp() {
  const server = new FakeServer(ORIGIN);
  const registry = await ServerRegistry.load(new MemoryFile());
  const sign = deviceSigner();
  const now = () => Math.floor(Date.now() / 1000);
  const sessions = new DeviceSessions({ network: server, sign, registry, now, onRevoked: vi.fn() });
  const service = new ServerService({
    ...{ registry, network: server, sign, now },
    allowlist: new NetworkAllowlist([]),
    confirm: new ScriptedConfirmations(),
    openedByUser: () => true,
    inspectLimit: new RateLimit(10, 60_000),
    obtained: (origin, signedIn) => sessions.adopt(origin, signedIn),
    obtaining: (origin, signingIn) => sessions.expect(origin, signingIn),
  });
  await service.join(`${ORIGIN}/i/welcome#${server.fingerprint}`, 'Ana');
  // As after a restart: the server is joined and no session is kept.
  sessions.forget(ORIGIN);
  return { server, service, sessions, pin: { origin: ORIGIN, fingerprint: server.fingerprint } };
}

describe('the window and the main process asking for a session at once', () => {
  it('sign in once, and the main process uses the window’s session', async () => {
    const { server, service, sessions, pin } = await setUp();
    const before = server.received.session.length;
    const [forWindow, forMain] = await Promise.all([service.signIn(ORIGIN), sessions.session(pin)]);
    expect(server.received.session).toHaveLength(before + 1);
    expect(forWindow.ok && forMain.ok && forMain.value.token === forWindow.value.token).toBe(true);
  });

  it('lets the main process sign in itself when the window’s sign-in fails', async () => {
    const { server, service, sessions, pin } = await setUp();
    const before = server.received.session.length;
    server.answers.challenge = () => {
      delete server.answers.challenge;
      return Promise.reject(new Error('offline'));
    };
    const [forWindow, forMain] = await Promise.all([service.signIn(ORIGIN), sessions.session(pin)]);
    expect(forWindow.ok).toBe(false);
    expect(forMain.ok).toBe(true);
    expect(server.received.session).toHaveLength(before + 1);
  });
});

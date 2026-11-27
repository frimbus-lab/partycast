// A server connection's ports, with HTTP requests held until the test answers them.

import type { ServerFrame } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { vi } from 'vitest';

import type { Result, ServerSession } from '../../shared/servers';
import type { ConnectionPorts, HttpResponse } from '../connection/ports';
import { FakeClock } from './clock';
import { FakeNetwork, HEALTHY_PROBE } from './network';
import { FakeSockets } from './sockets';

export const SERVER = {
  origin: 'https://amigos.example.com',
  fingerprint: 'pc1-x',
  name: 'Os Amigos',
  addedAt: 0,
};

interface Deferred {
  resolve(response: HttpResponse): void;
}

export const ok = (body: unknown): HttpResponse => ({
  status: 200,
  headers: { get: () => null },
  text: () => Promise.resolve(JSON.stringify(body)),
});

export function setup() {
  const clock = new FakeClock();
  const sockets = new FakeSockets();
  const pending = new Map<string, Deferred[]>();
  const fetch = vi.fn((url: string) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    return new Promise<HttpResponse>((resolve) => {
      pending.set(path, [...(pending.get(path) ?? []), { resolve }]);
    });
  });
  const signIn = vi.fn(
    (): Promise<Result<ServerSession>> =>
      Promise.resolve({
        ok: true,
        value: {
          server: SERVER,
          token: 't',
          expiresAt: 2 ** 40,
          member: build('Member'),
          media: [],
        },
      }),
  );
  const network = new FakeNetwork();
  const probe = vi.fn<ConnectionPorts['probe']>(() =>
    Promise.resolve({ ok: true, value: HEALTHY_PROBE }),
  );
  const ports: ConnectionPorts = {
    fetch,
    openSocket: sockets.open,
    clock,
    random: () => 0.5,
    signIn,
    probe,
    network,
  };
  /** Answers the oldest request for `path`. */
  const answer = (path: string, response: HttpResponse) => {
    const [first, ...rest] = pending.get(path) ?? [];
    pending.set(path, rest);
    first?.resolve(response);
  };
  return { ports, sockets, clock, fetch, signIn, answer, network, probe };
}

export const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

export function hello(resumed = false, seq = 0): ServerFrame {
  return {
    type: 'ready',
    member: build('Member', { id: 1 }),
    online: [1],
    cursor: { epoch: 'e', seq },
    resumed,
  };
}

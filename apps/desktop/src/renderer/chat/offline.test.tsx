import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  answerPing,
  chatMessage,
  connectChat,
  ME,
  type Request,
  settle,
} from '../test-support/chat';
import { REQUEUE_DELAY_MS } from './outboxes';

const composer = () => screen.getByRole('textbox', { name: 'Message #general' });
const send = (text: string) => {
  fireEvent.change(composer(), { target: { value: text } });
  fireEvent.keyDown(composer(), { key: 'Enter' });
};
const posts = (requests: readonly Request[]) =>
  requests.filter((request) => request.method === 'POST').map((request) => request.body);
const waiting = () =>
  [...document.querySelectorAll('.message__status--queued')].map((node) => node.textContent);

afterEach(() => {
  vi.restoreAllMocks();
});

/** A server that creates each posted message with the next id, answering when told. */
function creating(api: Awaited<ReturnType<typeof connectChat>>['api']) {
  let id = 10;
  const held: (() => void)[] = [];
  api.answer((request) => {
    if (request.method !== 'POST') {
      return undefined;
    }
    id += 1;
    const created = chatMessage(id, {
      authorId: 1,
      content: (request.body as { content: string }).content,
    });
    return new Promise((resolve) => held.push(() => resolve({ status: 201, body: created })));
  });
  return {
    /** Answers the oldest request held. */
    answer: async () => {
      await act(async () => held.shift()?.());
      await settle();
    },
  };
}

describe('writing while disconnected', () => {
  it('queues messages visibly and sends them once, in order, when the connection is back', async () => {
    const { api, services, socket } = await connectChat({ messages: [chatMessage(1)] });
    const server = creating(api);
    await act(async () => socket.closeWith(1006));
    send('first');
    send('second');
    expect(posts(api.requests)).toEqual([]);
    expect(waiting()).toEqual(['Waiting for the connection', 'Waiting for the connection']);
    // Unsent, so a restart to update must wait (ADR 0014).
    expect(services.outboxes.hasPending()).toBe(true);
    await act(async () => services.clock.advance(1_000));
    const next = services.sockets.last;
    await act(async () => {
      next.open();
      next.receive({
        type: 'ready',
        member: ME,
        online: [1],
        cursor: { epoch: 'e', seq: 0 },
        resumed: true,
      });
    });
    expect(posts(api.requests)).toEqual([]);
    await act(async () => answerPing(next));
    expect(posts(api.requests)).toEqual([{ content: 'first' }]);
    await server.answer();
    expect(posts(api.requests)).toEqual([{ content: 'first' }, { content: 'second' }]);
    await server.answer();
    expect(document.querySelector('.message--pending')).toBeNull();
    expect(services.outboxes.hasPending()).toBe(false);
    expect(screen.getByText('first')).toBeDefined();
    expect(screen.getByText('second')).toBeDefined();
  });

  it('puts a message back in the queue when its request misses a server that looks connected', async () => {
    const { api, services, socket } = await connectChat({ messages: [chatMessage(1)] });
    unreachable(api);
    send('hello?');
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(posts(api.requests)).toHaveLength(1);
    await missAgain(services, socket);
    expect(posts(api.requests)).toHaveLength(2);
    await missAgain(services, socket);
    // The connection keeps answering, yet the server never takes it: it fails.
    expect(posts(api.requests)).toHaveLength(3);
    expect(screen.getByRole('alert').textContent).toMatch(/^Not sent\. Could not reach the server/);
  });

  it('counts misses per connection, and none while the system is offline', async () => {
    const { api, services, socket } = await connectChat({ messages: [chatMessage(1)] });
    unreachable(api);
    send('hello?');
    await settle();
    await missAgain(services, socket);
    // A new connection starts the count over.
    const next = await reconnect(services);
    await settle();
    expect(posts(api.requests)).toHaveLength(3);
    await missAgain(services, next);
    expect(screen.queryByRole('alert')).toBeNull();
    // Offline, nothing goes out, nothing counts, and the silent connection is dropped.
    await act(async () => services.network.wake('offline'));
    await act(async () => services.clock.advance(REQUEUE_DELAY_MS));
    expect(posts(api.requests)).toHaveLength(4);
    expect(waiting()).toEqual(['Waiting for the connection']);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

/** Every message POST fails as if the network dropped it. */
function unreachable(api: Awaited<ReturnType<typeof connectChat>>['api']) {
  api.answer((request) =>
    request.method === 'POST' ? Promise.reject(new TypeError('Failed to fetch')) : undefined,
  );
}

type Harness = Awaited<ReturnType<typeof connectChat>>;

/** The connection answers its check, and the queue tries again after its delay. */
async function missAgain(services: Harness['services'], socket: Harness['socket']) {
  await act(async () => {
    services.clock.advance(1_000);
    answerPing(socket);
    services.clock.advance(REQUEUE_DELAY_MS);
  });
  await settle();
}

/** Drops the connection and completes the next one, caught up. */
async function reconnect(services: Harness['services']) {
  await act(async () => services.sockets.last.closeWith(1006));
  await act(async () => services.clock.advance(1_000));
  const next = services.sockets.last;
  await act(async () => {
    next.open();
    next.receive({
      type: 'ready',
      member: ME,
      online: [1],
      cursor: { epoch: 'e', seq: 0 },
      resumed: true,
    });
    answerPing(next);
  });
  return next;
}

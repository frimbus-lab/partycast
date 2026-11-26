// After the stream starts over (a resync), the reader keeps their place, their scroll mode
// and a divider at the read position the channel reopens with.

import { build } from '@partycast/testing';
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  chatMessage,
  connectChat,
  fakeScrollGeometry,
  scrollList,
  settle,
} from '../test-support/chat';

let restore: () => void = () => undefined;

afterEach(() => {
  restore();
});

const messages = Array.from({ length: 60 }, (_, n) => chatMessage(n + 1));
const pages = (requests: { path: string; query: URLSearchParams }[]) =>
  requests.filter((request) => request.path === '/channels/1/messages');

async function resync(socket: { receive(frame: Record<string, unknown>): void }) {
  await act(async () => {
    socket.receive({
      type: 'ready',
      member: build('Member', { id: 1 }),
      online: [1],
      cursor: { epoch: 'after-restart', seq: 0 },
      resumed: false,
    });
  });
  await settle();
}

describe('a resync', () => {
  it('refetches around the reader’s place while browsing, and keeps browsing', async () => {
    restore = fakeScrollGeometry();
    const { api, socket } = await connectChat({ messages });
    scrollList(2000);
    const before = pages(api.requests).length;
    await resync(socket);
    const after = pages(api.requests).slice(before);
    expect(after.map((request) => request.query.get('around'))).toEqual(['60']);
    expect(screen.getByRole('button', { name: /^Jump to present/ })).toBeDefined();
    expect(document.querySelector<HTMLElement>('.chat__scroller')?.scrollTop).toBe(2000);
  });

  it('refetches the newest page while following, and keeps following', async () => {
    restore = fakeScrollGeometry();
    const { api, socket } = await connectChat({ messages });
    const before = pages(api.requests).length;
    await resync(socket);
    const after = pages(api.requests).slice(before);
    expect(
      after.map((request) => [request.query.get('around'), request.query.get('after')]),
    ).toEqual([[null, null]]);
    expect(screen.queryByRole('button', { name: /^Jump to present/ })).toBeNull();
  });

  it('moves the unread divider to the read position the channel reopens with', async () => {
    restore = fakeScrollGeometry();
    const { api, socket } = await connectChat({
      messages,
      readStates: [{ channelId: 1, lastReadId: 3, mentions: 0 }],
    });
    const next = () => document.querySelector('[data-key="unread"]')?.nextElementSibling;
    expect(next()?.getAttribute('data-key')).toBe('message-4');
    // Read elsewhere meanwhile: the snapshot after the restart reads up to 40.
    api.answer((request) =>
      request.path === '/read-states'
        ? { status: 200, body: [{ channelId: 1, lastReadId: 40, mentions: 0 }] }
        : undefined,
    );
    await resync(socket);
    expect(next()?.getAttribute('data-key')).toBe('message-41');
  });
});

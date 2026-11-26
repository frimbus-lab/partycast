import type { ServerFrame } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Locale } from '../i18n/translate';
import { ServerConnection } from '../store/server-connection';
import { ORIGIN, renderWith, testServices } from '../test-support/render';
import { ServerView } from './ServerView';
import { displayStatus } from './StatusBadge';

const SERVER = { origin: ORIGIN, fingerprint: 'pc1-x', name: 'Os Amigos', addedAt: 0 };
const JOINED_AT = Date.UTC(2026, 0, 15) / 1000;

const ok = (body: unknown) => ({
  status: 200,
  headers: { get: () => null },
  text: () => Promise.resolve(JSON.stringify(body)),
});

const routes: Record<string, unknown> = {
  '/api/v1/members': [
    build('Member', { id: 1, nickname: 'Ana', role: 'owner', joinedAt: JOINED_AT }),
    build('Member', { id: 2, nickname: 'Bruno', role: 'admin' }),
    build('Member', { id: 3, nickname: 'Carla', role: 'member' }),
  ],
  '/api/v1/channels': [
    build('Channel', { id: 1, name: 'general', position: 0, lastMessageId: 4 }),
    build('Channel', { id: 2, name: 'game-night', position: 1, lastMessageId: 9 }),
  ],
  '/api/v1/read-states': [
    build('ReadState', { channelId: 1, lastReadId: 4, mentions: 0 }),
    build('ReadState', { channelId: 2, lastReadId: 3, mentions: 2 }),
  ],
};

async function connect(locale: Locale = 'en') {
  const services = testServices(locale);
  const fetch = vi.fn((url: string) => Promise.resolve(ok(routes[new URL(url).pathname] ?? [])));
  const ports = {
    fetch,
    openSocket: services.sockets.open,
    clock: services.clock,
    random: () => 0.5,
    signIn: services.bridge.servers.signIn,
  };
  const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
  renderWith(<ServerView connection={connection} />, locale, services);
  await act(async () => connection.start());
  const socket = services.sockets.last;
  const ready: ServerFrame = {
    type: 'ready',
    member: build('Member', { id: 1, nickname: 'Ana', role: 'owner', joinedAt: JOINED_AT }),
    online: [1, 2],
    cursor: { epoch: 'e', seq: 0 },
    resumed: false,
  };
  await act(async () => {
    socket.open();
    socket.receive(ready);
  });
  return { connection, socket, services };
}

describe('ServerView', () => {
  it('shows the community, its connection, channels and members', async () => {
    await connect();
    expect(screen.getByRole('heading', { name: 'Os Amigos', level: 1 })).toBeDefined();
    expect(screen.getByRole('status').textContent).toBe('Connected');
    const channels = screen.getByRole('navigation', { name: 'Text channels' });
    expect(
      [...channels.querySelectorAll('li button')].map((button) =>
        button.getAttribute('aria-label'),
      ),
    ).toEqual(['general', 'game-night, unread, 2 mentions']);
    expect(screen.getByRole('heading', { name: 'general', level: 2 })).toBeDefined();
    const members = screen.getByRole('complementary', { name: /Members/ });
    expect(members.textContent).toContain('3 members');
    expect(screen.getByRole('heading', { name: 'Online — 2' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Offline — 1' })).toBeDefined();
    expect(screen.getByText('Ana (you)').closest('li')?.getAttribute('title')).toBe(
      'Member since Jan 15, 2026',
    );
  });

  it('switches channels, opening each one’s chat', async () => {
    await connect();
    fireEvent.click(screen.getByRole('button', { name: 'game-night, unread, 2 mentions' }));
    expect(
      screen
        .getByRole('button', { name: 'game-night, unread, 2 mentions' })
        .getAttribute('aria-current'),
    ).toBe('page');
    expect(screen.getByRole('heading', { name: 'game-night', level: 2 })).toBeDefined();
    expect(screen.getByRole('textbox', { name: 'Message #game-night' })).toBeDefined();
  });

  it('follows realtime events', async () => {
    const { socket } = await connect('pt-BR');
    act(() => {
      socket.receive({ type: 'presence', seq: 1, memberId: 3, online: true });
      socket.receive({
        type: 'memberJoined',
        seq: 2,
        member: build('Member', { id: 4, nickname: 'Diego', role: 'moderator' }),
      });
      socket.receive({ type: 'channelDeleted', seq: 3, channelId: 1 });
    });
    expect(screen.getByRole('heading', { name: 'Online — 3' })).toBeDefined();
    expect(screen.getByText('Moderador')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'general' })).toBeNull();
    expect(screen.getByText('Ana (você)')).toBeDefined();
  });

  it('says when the connection is lost and reconnects on request', async () => {
    const { socket, services } = await connect();
    act(() => socket.closeWith(1006));
    expect(screen.getByRole('status').textContent).toBe('Connection lost. Reconnecting…');
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    await act(async () => undefined);
    expect(services.sockets.opened).toHaveLength(2);
  });

  it('explains a connection that stopped, in Brazilian Portuguese', async () => {
    const { socket } = await connect('pt-BR');
    act(() => socket.closeWith(4004));
    expect(screen.getByRole('status').textContent).toBe('Desconectado');
    expect(screen.getByText(/Esta conta já tem 8 conexões/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Reconectar' })).toBeDefined();
  });
});

describe('displayStatus', () => {
  it('is connected only once the snapshot has loaded', () => {
    expect(displayStatus({ status: { state: 'connected' }, synced: false })).toBe('connecting');
    expect(displayStatus({ status: { state: 'connected' }, synced: true })).toBe('connected');
    expect(displayStatus({ status: { state: 'stopped' }, synced: true })).toBe('failed');
  });
});

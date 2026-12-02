import type { ServerFrame } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Locale } from '../i18n/translate';
import { ServerConnection } from '../store/server-connection';
import { ORIGIN, renderWith, testServices } from '../test-support/render';
import { membersShortcut } from './members-panel';
import { ServerView } from './ServerView';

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
    build('Channel', { id: 1, name: 'general', kind: 'text', position: 0, lastMessageId: 4 }),
    build('Channel', { id: 2, name: 'game-night', kind: 'text', position: 1, lastMessageId: 9 }),
  ],
  '/api/v1/read-states': [
    build('ReadState', { channelId: 1, lastReadId: 4, mentions: 0 }),
    build('ReadState', { channelId: 2, lastReadId: 3, mentions: 2 }),
  ],
};

function readyFrame(): ServerFrame {
  return {
    type: 'ready',
    member: build('Member', { id: 1, nickname: 'Ana', role: 'owner', joinedAt: JOINED_AT }),
    online: [1, 2],
    cursor: { epoch: 'e', seq: 0 },
    resumed: false,
  };
}

/** An answer that never comes, so what asked for it stays loading. */
const PENDING = Symbol('pending');

async function connect(locale: Locale = 'en', overrides: Record<string, unknown> = {}) {
  const services = testServices(locale);
  const answers = { ...routes, ...overrides };
  const fetch = vi.fn((url: string) => {
    const body = answers[new URL(url).pathname];
    return body === PENDING ? new Promise<never>(() => {}) : Promise.resolve(ok(body ?? []));
  });
  const ports = {
    fetch,
    openSocket: services.sockets.open,
    clock: services.clock,
    random: () => 0.5,
    signIn: services.bridge.servers.signIn,
    probe: services.bridge.servers.probe,
    network: services.network,
  };
  const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
  renderWith(<ServerView connection={connection} />, locale, services);
  await act(async () => connection.start());
  const socket = services.sockets.last;
  await act(async () => {
    socket.open();
    socket.receive(readyFrame());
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
    expect(screen.getByRole('complementary', { name: 'Members — 3' })).toBeDefined();
    // Those online under their role, highest first, without empty roles; then the rest.
    const headings = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(['Owner — 1', 'Admins — 1', 'Offline — 1']);
    const admins = screen.getByRole('heading', { name: 'Admins — 1' }).closest('section');
    expect(within(admins as HTMLElement).getByText('Bruno')).toBeDefined();
    // The heading names the role, so the rows do not.
    expect(screen.queryByText('Admin')).toBeNull();
    expect(screen.getByText('Ana (you)').closest('li')?.getAttribute('title')).toBe(
      'Member since Jan 15, 2026',
    );
  });

  it('groups new members after members, and a role a newer server adds with the members', async () => {
    const { socket } = await connect();
    act(() => {
      socket.receive({
        type: 'memberJoined',
        seq: 1,
        member: build('Member', { id: 4, nickname: 'Nina', role: 'newMember' }),
      });
      const streamer = { ...build('Member', { id: 5, nickname: 'Rui' }), role: 'streamer' };
      socket.receive({ type: 'memberJoined', seq: 2, member: streamer as never });
      for (const [seq, memberId] of [
        [3, 3],
        [4, 4],
        [5, 5],
      ]) {
        socket.receive({ type: 'presence', seq, memberId, online: true } as ServerFrame);
      }
    });
    const groups = [...document.querySelectorAll('.members__group')].map((group) => [
      group.querySelector('h3')?.textContent,
      [...group.querySelectorAll('.member__name')].map((name) => name.textContent),
    ]);
    expect(groups).toEqual([
      ['Owner — 1', ['Ana (you)']],
      ['Admins — 1', ['Bruno']],
      ['Members — 2', ['Carla', 'Rui']],
      ['New members — 1', ['Nina']],
    ]);
  });

  it('shows skeleton messages while the channel’s history loads', async () => {
    await connect('en', { '/api/v1/channels/1/messages': PENDING });
    const loading = screen
      .getAllByRole('status')
      .find((region) => region.textContent === 'Loading messages…');
    expect(loading?.getAttribute('aria-busy')).toBe('true');
    expect(loading?.querySelectorAll('.skeleton__row').length).toBeGreaterThan(0);
  });

  it('says when the server has no channels, in the sidebar and the main area', async () => {
    await connect('en', { '/api/v1/channels': [] });
    const channels = screen.getByRole('navigation', { name: 'Text channels' });
    expect(channels.querySelector('.empty-state')?.textContent).toBe(
      'This server has no channels yet.',
    );
    expect(screen.getByRole('main').querySelector('.empty-state')?.textContent).toBe(
      'Pick a channel to start talking.',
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
    expect(screen.getByRole('heading', { name: 'Membros — 1' })).toBeDefined();
    const offline = screen.getByRole('heading', { name: 'Offline — 1' }).closest('section');
    expect(within(offline as HTMLElement).getByText('Diego')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'general' })).toBeNull();
    expect(screen.getByText('Ana (você)')).toBeDefined();
  });

  it('stays quiet through a blip, then explains a lost connection and reconnects on request', async () => {
    const { socket, services } = await connect();
    const banner = () => document.querySelector('.connection-banner')?.textContent;
    // At rest the connection takes no line of its own; trouble shows one under the header.
    const line = () => document.querySelector('.status-line')?.textContent;
    expect(line()).toBeUndefined();
    act(() => socket.closeWith(1006));
    expect(screen.getByRole('status').textContent).toBe('Connected');
    expect(banner()).toBeUndefined();
    expect(line()).toBeUndefined();
    await act(async () => services.clock.advance(3_000));
    expect(screen.getByRole('status').textContent).toBe('Connection lost. Reconnecting…');
    expect(line()).toBe('Connection lost. Reconnecting…');
    expect(banner()).toBe('Lost the connection to Os Amigos. Trying again…Retry now');
    await act(async () => services.sockets.last.closeWith(1006));
    expect(banner()).toBe('Lost the connection to Os Amigos. Trying again in 1 second.Retry now');
    fireEvent.click(screen.getByRole('button', { name: 'Retry now' }));
    await act(async () => undefined);
    expect(services.sockets.opened).toHaveLength(3);
    await act(async () => {
      services.sockets.last.open();
      services.sockets.last.receive({ ...readyFrame(), resumed: true });
    });
    expect(banner()).toBe('Reconnected');
    expect(screen.getByRole('status').textContent).toBe('Connected');
    expect(line()).toBeUndefined();
    await act(async () => services.clock.advance(3_000));
    expect(banner()).toBeUndefined();
  });

  it('explains a connection that stopped, in Brazilian Portuguese', async () => {
    const { socket } = await connect('pt-BR');
    act(() => socket.closeWith(4004));
    expect(screen.getByRole('status').textContent).toBe('Desconectado');
    expect(screen.getByText(/Esta conta já tem 8 conexões/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Reconectar' })).toBeDefined();
  });

  it('shows or hides the member list from the channel header, remembered for the server', async () => {
    const { services } = await connect();
    const toggle = screen.getByRole('button', { name: 'Members' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe('members');
    expect(screen.getByRole('complementary')).toBeDefined();
    fireEvent.click(toggle);
    await waitFor(() => expect(services.settings.get().layout.membersHidden).toEqual([ORIGIN]));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    act(() => membersShortcut.emit());
    await waitFor(() => expect(screen.getByRole('complementary')).toBeDefined());
    expect(services.settings.get().layout.membersHidden).toEqual([]);
  });

  it('keeps the member list out of a narrow window until asked for, then over the chat', async () => {
    await connect();
    act(() => {
      window.innerWidth = 1000;
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.queryByRole('complementary')).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Members' });
    const open = () => {
      fireEvent.click(toggle);
      return screen.getByRole('complementary');
    };
    const list = open();
    expect(list.parentElement?.className).toBe('server server--members-overlay');
    const close = screen.getByRole('button', { name: 'Hide the member list' });
    expect(document.activeElement).toBe(close);
    // Escape anywhere closes it, before the chat hears it, and focus returns to the toggle.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(toggle);
    // A press outside it closes it; one inside does not.
    fireEvent.mouseDown(open());
    expect(screen.getByRole('complementary')).toBeDefined();
    fireEvent.mouseDown(screen.getByRole('heading', { name: 'Os Amigos' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    // Its close button and the toggle close it too.
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Hide the member list' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    open();
    fireEvent.mouseDown(toggle);
    fireEvent.click(toggle);
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('forgets the oldest server’s choice past the limit', async () => {
    const { services } = await connect();
    const others = Array.from({ length: 500 }, (_, index) => `https://s${index}.example`);
    await act(() => services.settings.change({ layout: { membersHidden: others } }));
    fireEvent.click(screen.getByRole('button', { name: 'Members' }));
    await waitFor(() => expect(services.settings.get().layout.membersHidden.at(-1)).toBe(ORIGIN));
    const hidden = services.settings.get().layout.membersHidden;
    expect(hidden).toHaveLength(500);
    expect(hidden[0]).toBe('https://s1.example');
  });

  it('puts an open list back in its column when the window widens', async () => {
    await connect();
    act(() => {
      window.innerWidth = 1000;
      window.dispatchEvent(new Event('resize'));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Members' }));
    act(() => {
      window.innerWidth = 1280;
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByRole('complementary').parentElement?.className).toBe(
      'server server--members-column',
    );
    expect(screen.queryByRole('button', { name: 'Hide the member list' })).toBeNull();
  });
});

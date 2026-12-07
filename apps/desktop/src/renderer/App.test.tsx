import { build } from '@partycast/testing';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APPEARANCE } from '../shared/settings';
import { App, DEV_ROUTES } from './App';
import type { Locale } from './i18n/translate';
import { PNG } from './test-support/profile';
import { LINK, ORIGIN, preview, testServices } from './test-support/render';

const SERVER = {
  origin: ORIGIN,
  fingerprint: preview().fingerprint,
  name: 'Os Amigos',
  addedAt: 0,
};

function start(locale: Locale = 'en') {
  const services = testServices(locale);
  const result = render(<App services={services} />);
  return { ...result, services, bridge: services.bridge };
}

afterEach(() => {
  window.location.hash = '';
});

describe('App', () => {
  it('welcomes a first-time user with the add-server screen', async () => {
    start();
    expect(await screen.findByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
    expect(screen.queryByRole('navigation', { name: 'Servers' })).toBeNull();
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('opens the invitation the app was started with', async () => {
    const services = testServices();
    services.bridge.servers.takeInvitation.mockResolvedValue(LINK);
    services.bridge.servers.inspect.mockResolvedValue({ ok: true, value: preview() });
    render(<App services={services} />);
    expect(await screen.findByRole('heading', { name: 'Os Amigos' })).toBeDefined();
    expect(services.bridge.servers.inspect).toHaveBeenCalledWith(LINK);
  });

  it('shows the first joined server, and switches to invitations opened later', async () => {
    const services = testServices();
    const { bridge } = services;
    bridge.servers.list.mockResolvedValue([SERVER]);
    bridge.servers.inspect.mockResolvedValue({ ok: true, value: preview({ name: 'Outra' }) });
    render(<App services={services} />);
    expect(await screen.findByRole('heading', { name: 'Os Amigos', level: 1 })).toBeDefined();
    expect(screen.getByRole('navigation', { name: 'Servers' })).toBeDefined();
    act(() => bridge.deliver(LINK));
    expect(await screen.findByRole('heading', { name: 'Outra' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(await screen.findByRole('heading', { name: 'Os Amigos', level: 1 })).toBeDefined();
  });

  it('lists the servers again when a linked device had this one join another', async () => {
    const { bridge } = start();
    expect(await screen.findByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
    bridge.servers.list.mockResolvedValue([SERVER]);
    act(() => bridge.changeDevices());
    expect(await screen.findByRole('navigation', { name: 'Servers' })).toBeDefined();
  });

  it('joins from the add-server screen and lands in the server view', async () => {
    const { bridge, services } = start();
    bridge.servers.inspect.mockResolvedValue({ ok: true, value: preview() });
    const session = {
      server: SERVER,
      token: 't',
      expiresAt: 2 ** 40,
      member: build('Member', { nickname: 'Ana' }),
      media: [],
    };
    bridge.servers.join.mockResolvedValue({ ok: true, value: session });
    fireEvent.change(await screen.findByLabelText('Invitation link'), { target: { value: LINK } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    bridge.servers.list.mockResolvedValue([SERVER]);
    fireEvent.change(await screen.findByLabelText('Your nickname'), { target: { value: 'Ana' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join server' }));
    expect(await screen.findByRole('heading', { name: 'Os Amigos', level: 1 })).toBeDefined();
    // The nickname typed is the server's own, recorded before it connected.
    await waitFor(() =>
      expect(services.settings.get().profile.servers[ORIGIN]).toEqual({
        custom: ['nickname'],
        sent: {},
      }),
    );
    expect(screen.getByRole('status').textContent).toBe('Connecting…');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Os Amigos' }).getAttribute('aria-current')).toBe(
        'page',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add a server' }));
    expect(await screen.findByRole('heading', { name: 'Add a server' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Os Amigos', level: 1 })).toBeDefined();
  });

  it('sends the picture chosen when joining once the server is joined', async () => {
    const { bridge, services } = start();
    vi.spyOn(services.profileSync, 'sendJoinPicture').mockResolvedValue();
    await services.settings.load();
    bridge.servers.inspect.mockResolvedValue({ ok: true, value: preview() });
    const member = build('Member', { nickname: 'Ana' });
    const session = { server: SERVER, token: 't', expiresAt: 2 ** 40, member, media: [] };
    bridge.servers.join.mockResolvedValue({ ok: true, value: session });
    bridge.profile.pickPicture.mockResolvedValue({ ok: true, bytes: PNG, type: 'image/png' });
    fireEvent.change(await screen.findByLabelText('Invitation link'), { target: { value: LINK } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(await screen.findByLabelText('Your nickname'), { target: { value: 'Ana' } });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a picture…' }));
    await screen.findByRole('button', { name: 'Use my default picture' });
    fireEvent.click(screen.getByRole('button', { name: 'Join server' }));
    await waitFor(() =>
      expect(services.settings.get().profile.servers[ORIGIN]?.custom).toEqual([
        'nickname',
        'picture',
      ]),
    );
    await waitFor(() =>
      expect(services.profileSync.sendJoinPicture).toHaveBeenCalledWith(ORIGIN, PNG),
    );
  });

  it('runs the profile sync, which itself waits for the settings to load', async () => {
    const services = testServices();
    const start = vi.spyOn(services.profileSync, 'start');
    render(<App services={services} />);
    await screen.findByRole('heading', { name: 'Got an invitation?' });
    expect(start).toHaveBeenCalledTimes(1);
    expect(services.settings.isLoaded()).toBe(false);
  });

  it('says when the saved servers cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const services = testServices('pt-BR');
    services.bridge.servers.list.mockRejectedValue(new Error('corrupt'));
    render(<App services={services} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /^O PartyCast não conseguiu ler/,
    );
  });

  it('follows the system language, and the language and theme the user picks', async () => {
    const { bridge } = start('pt-BR');
    expect(await screen.findByRole('heading', { name: 'Recebeu um convite?' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Configurações de usuário' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Idioma' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Idioma' }), {
      target: { value: 'en' },
    });
    expect(await screen.findByRole('tab', { name: 'Language' })).toBeDefined();
    expect(
      screen.getByRole('option', { name: 'Same as system (Português (Brasil))' }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole('tab', { name: 'Appearance' }));
    fireEvent.click(screen.getByRole('radio', { name: 'PartyCast Light' }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
    expect(bridge.settings.change).toHaveBeenCalledWith({ locale: 'en' });
    expect(bridge.settings.change).toHaveBeenCalledWith({
      appearance: { ...DEFAULT_APPEARANCE, theme: 'partycast-light' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    expect(await screen.findByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
  });

  it('follows settings changed in another window', async () => {
    const { bridge, services } = start();
    await services.settings.load();
    // Settings changed elsewhere arrive as a broadcast, after the change is stored.
    await act(async () =>
      bridge.changeSettings({
        ...services.settings.get(),
        appearance: { ...DEFAULT_APPEARANCE, theme: 'partycast-light' },
      }),
    );
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('reports this device’s presence to its servers, now and as it changes', async () => {
    const services = testServices();
    const { bridge, sockets } = services;
    bridge.servers.list.mockResolvedValue([SERVER]);
    bridge.presence.status.mockResolvedValue('idle');
    const member = build('Member', { id: 1 });
    bridge.servers.signIn.mockResolvedValue({
      ok: true,
      value: { server: SERVER, token: 't', expiresAt: 2 ** 40, member, media: [] },
    });
    render(<App services={services} />);
    await waitFor(() => expect(sockets.opened).toHaveLength(1));
    const socket = sockets.last;
    await act(async () => {
      socket.open();
      socket.receive({
        type: 'ready',
        member,
        online: [1],
        cursor: { epoch: 'e', seq: 0 },
        resumed: false,
      });
    });
    expect(socket.sent.filter((frame) => frame.type === 'status')).toEqual([
      { type: 'status', status: 'idle' },
    ]);
    act(() => bridge.changePresence('online'));
    expect(socket.sent.at(-1)).toEqual({ type: 'status', status: 'online' });
  });

  it('shows the app on a developer route in an installed build', async () => {
    window.location.hash = `${DEV_ROUTES}stream-check`;
    const { bridge } = start();
    expect(await screen.findByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
    await waitFor(() => expect(bridge.app.testHooks).toHaveBeenCalled());
    expect(screen.queryByRole('heading', { name: 'Stream check' })).toBeNull();
  });

  it('keeps the stream check on a developer route, in a build that is not packaged', async () => {
    const services = testServices();
    services.bridge.app.testHooks.mockResolvedValue(true);
    window.location.hash = `${DEV_ROUTES}stream-check`;
    render(<App services={services} />);
    expect(await screen.findByRole('heading', { name: 'Stream check', level: 2 })).toBeDefined();
    act(() => {
      window.location.hash = '';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
  });
});

describe('focus', () => {
  it('offers a skip link to the main content', async () => {
    start();
    await screen.findByRole('heading', { name: 'Got an invitation?' });
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skip.getAttribute('href')).toBe('#content');
    expect(document.getElementById('content')?.tagName).toBe('MAIN');
  });

  it('moves focus to the new screen when the view changes', async () => {
    const services = testServices();
    const { bridge } = services;
    bridge.servers.list.mockResolvedValue([SERVER]);
    bridge.servers.inspect.mockResolvedValue({ ok: false, reason: 'unreachable' });
    render(<App services={services} />);
    const server = await screen.findByRole('heading', { name: 'Os Amigos', level: 1 });
    await waitFor(() => expect(document.activeElement).toBe(server));
    act(() => bridge.deliver(LINK));
    const failed = await screen.findByRole('heading', { name: 'This invitation didn’t work' });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    const back = await screen.findByRole('heading', { name: 'Os Amigos', level: 1 });
    await waitFor(() => expect(document.activeElement).toBe(back));
    expect(failed.isConnected).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Add a server' }));
    // A screen whose job is one field focuses that field.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Invitation link')),
    );
  });
});

describe('identity notice', () => {
  it('warns when no system keyring protects the seed', async () => {
    const services = testServices();
    services.bridge.identity.status.mockResolvedValue({ protection: 'none' });
    render(<App services={services} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/stored unencrypted/);
  });

  it('can be dismissed for good, remembered by the main process, and stays in Advanced', async () => {
    const services = testServices();
    services.bridge.identity.status.mockResolvedValue({ protection: 'none' });
    const { unmount } = render(<App services={services} />);
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(services.settings.get().notices).toEqual({ identityDismissed: true });
    unmount();
    // The next launch neither shows nor announces it.
    render(<App services={services} />);
    await screen.findByRole('heading', { name: 'Got an invitation?' });
    await act(async () => undefined);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/stored unencrypted/)).toBeNull();
    act(() => services.overlays.openSettings('advanced'));
    const identity = await screen.findByRole('region', { name: 'Identity' });
    expect(identity.textContent).toMatch(/stored unencrypted on this device/);
  });

  it('says nothing when the keyring protects it', async () => {
    start();
    await screen.findByRole('heading', { name: 'Got an invitation?' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reports an identity that could not be loaded', async () => {
    const services = testServices();
    services.bridge.identity.status.mockRejectedValue(new Error('keyring locked'));
    render(<App services={services} />);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Your device identity could not be loaded. Restart PartyCast to try again.',
    );
  });
});

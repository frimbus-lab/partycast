import { build } from '@partycast/testing';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { App } from '../App';
import { connectChat, settle } from '../test-support/chat';
import { testServices } from '../test-support/render';

const general = build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 });
const lounge = build('Channel', { id: 5, name: 'Lounge', kind: 'voice', position: 1 });

const ctrlK = () =>
  act(() =>
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }),
    ),
  );
const field = () => screen.getByRole('combobox', { name: 'Channel, server or setting' });
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const options = () => screen.queryAllByRole('option').map((option) => option.textContent);

describe('the quick switcher', () => {
  it('names the prefixes under the empty field, as its description', async () => {
    await connectChat({ channels: [general] });
    ctrlK();
    const hint = document.getElementById(field().getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(
      'Start with # for text channels, ! for voice channels, * for servers, > for settings.',
    );
    type('g');
    expect(field().hasAttribute('aria-describedby')).toBe(false);
    expect(screen.queryByText(/^Start with #/)).toBeNull();
  });

  it('shows a voice channel’s server with focus on it, without joining it', async () => {
    const { services, api } = await connectChat({
      channels: [general, lounge],
      media: ['voice'],
    });
    ctrlK();
    type('!');
    expect(options()).toEqual(['Lounge, voice channelOs Amigos']);
    fireEvent.keyDown(field(), { key: 'Enter' });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Join Lounge/ })),
    );
    expect(services.voice.isIn(services.connections.list()[0]?.server.origin ?? '', 5)).toBe(false);
    expect(api.requests.some((request) => request.path.endsWith('/voice-token'))).toBe(false);
  });

  it('leaves out the voice channels of a server that offers no voice', async () => {
    await connectChat({ channels: [general, lounge] });
    ctrlK();
    type('!');
    expect(screen.getByText('Nothing matches.')).toBeDefined();
  });

  it('keeps servers after *, and shows the chosen one', async () => {
    const { services } = await connectChat({ channels: [general] });
    const shown: string[] = [];
    services.navigation.onOpen((origin) => shown.push(origin));
    ctrlK();
    type('*');
    expect(options()).toEqual(['Os AmigosServer']);
    fireEvent.mouseDown(screen.getByRole('option'));
    expect(shown).toEqual([services.connections.list()[0]?.server.origin]);
  });

  it('opens the User Settings at a setting chosen after >', async () => {
    const services = testServices();
    render(<App services={services} />);
    await screen.findByRole('heading', { level: 1 });
    ctrlK();
    type('>idioma');
    expect(options()).toEqual(['LanguageSettings · Language']);
    fireEvent.keyDown(field(), { key: 'Enter' });
    const settings = screen.getByRole('dialog', { name: 'User Settings' });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(settings).getByRole('combobox', { name: 'Language' }),
      ),
    );
    expect(services.overlays.get()).toMatchObject({ kind: 'settings', section: 'language' });
  });
});

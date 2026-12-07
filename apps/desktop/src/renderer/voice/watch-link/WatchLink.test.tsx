import type { WatchLink } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Answer, ChatFixture, Request } from '../../test-support/chat';
import { settle } from '../../test-support/chat';
import { inLounge, joinLounge, panel, sidebar, voiceView } from '../../test-support/lounge';
import { VIDEO } from '../../test-support/watch-link';

const ORIGIN = 'https://amigos.example.com';
const SOURCES = ['microphone', 'screenShare', 'screenShareAudio'];
const CODE = 'thisisthewatchcodesecret27';
const LINK: WatchLink = build('WatchLink', {
  id: 12,
  code: CODE,
  maxGuests: 10,
  publish: build('VoiceToken', { sources: ['microphone', 'screenShare', 'screenShareAudio'] }),
});

/** The server: voice, and watch links answered as `create` says. */
function server(create: () => Answer | Promise<Answer> = () => ({ status: 200, body: LINK })) {
  return (request: Request): Answer | Promise<Answer> | undefined => {
    if (request.path === '/channels/5/voice-token') {
      const body = { token: 'lk', expiresAt: 2 ** 40, identity: '1', sources: SOURCES };
      return { status: 200, body };
    }
    if (request.path === '/watch-links' && request.method === 'POST') {
      return create();
    }
    return request.path.startsWith('/watch-links/') ? { status: 204 } : undefined;
  };
}

/** Ana in Lounge, sharing her screen with the computer's sound, on a server with watch links. */
async function sharingInLounge(fixture: ChatFixture = {}) {
  const chat = await joinLounge({
    media: ['voice', 'screenShare', 'watchLinks'],
    answer: server(),
    ...fixture,
  });
  chat.room.tracks = { video: VIDEO };
  const capture = chat.services.bridge.capture;
  capture.pick.mockResolvedValue({ ok: true, audio: 'system', quality: 'standard' });
  fireEvent.click(panel().getByRole('button', { name: 'Share your screen' }));
  await settle();
  return chat;
}

const dialog = () => within(screen.getByRole('dialog', { name: 'Watch in a browser' }));
const invite = () => panel().getByRole('button', { name: 'Invite to watch in a browser' });

async function createLink() {
  fireEvent.click(invite());
  fireEvent.click(dialog().getByRole('button', { name: 'Create link' }));
  await settle();
}

describe('inviting browser guests', () => {
  it('is offered only on a server with watch links', async () => {
    await sharingInLounge({ media: ['voice', 'screenShare'] });
    expect(panel().getByText('You are sharing your screen and audio')).toBeTruthy();
    expect(panel().queryByRole('button', { name: 'Invite to watch in a browser' })).toBeNull();
  });

  it('says what guests will receive before anything is created', async () => {
    const { api } = await sharingInLounge();
    fireEvent.click(invite());
    const shown = dialog();
    expect(shown.getByText('Your shared screen, at 720p and 30 frames a second.')).toBeTruthy();
    const computer = shown.getByRole('switch', { name: 'Guests hear your computer’s sound' });
    expect(computer).toHaveProperty('checked', false);
    expect(shown.getByText(/the voice call included/)).toBeTruthy();
    const microphone = shown.getByRole('switch', { name: 'Guests hear my microphone' });
    expect(microphone).toHaveProperty('checked', true);
    expect(shown.getByText(/never hear the other members’ microphones/)).toBeTruthy();
    fireEvent.click(computer);
    expect(shown.queryByText(/never hear/)).toBeNull();
    expect(api.requests.filter((request) => request.path === '/watch-links')).toEqual([]);
  });

  it('creates a link to copy, which stays when the dialog is closed and opened again', async () => {
    const { services } = await sharingInLounge();
    services.bridge.servers.copyWatchLink.mockResolvedValue({ ok: true, value: null });
    await createLink();
    const link = dialog().getByLabelText('Link for guests');
    expect(link).toHaveProperty('value', `${ORIGIN}/watch#${CODE}`);
    expect(dialog().getByText('Nobody is watching yet.')).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Copy' }));
    await settle();
    expect(services.bridge.servers.copyWatchLink).toHaveBeenCalledWith(
      ORIGIN,
      `${ORIGIN}/watch#${CODE}`,
    );
    expect(dialog().getByRole('button', { name: 'Copied' })).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    fireEvent.click(panel().getByRole('button', { name: 'Watching in a browser: 0 of 10' }));
    expect(dialog().getByLabelText('Link for guests')).toHaveProperty(
      'value',
      `${ORIGIN}/watch#${CODE}`,
    );
  });

  it('says when the link could not be copied', async () => {
    const { services } = await sharingInLounge();
    services.bridge.servers.copyWatchLink.mockResolvedValue({
      ok: false,
      reason: 'invalid_request',
    });
    await createLink();
    fireEvent.click(dialog().getByRole('button', { name: 'Copy' }));
    await settle();
    expect(dialog().getByText(/Couldn’t copy the link/)).toBeTruthy();
  });

  it('shows the guests by the names they typed, as text, marked as guests', async () => {
    const { services } = await sharingInLounge();
    await createLink();
    const guests = [
      { identity: 'guest-a', name: 'Bruno' },
      { identity: 'guest-b', name: '<img src=x onerror=alert(1)>' },
    ];
    await act(async () => services.watchRooms.last.events.guests(guests));
    const list = within(dialog().getByRole('region', { name: 'Guests watching' }));
    expect(list.getByText('2 of 10 guests watching')).toBeTruthy();
    expect(list.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(list.queryByRole('img')).toBeNull();
    expect(list.getAllByText('guest')).toHaveLength(2);
    // Bruno the guest is not Bruno the member: a guest, with no picture.
    expect(list.getByText('Bruno').closest('li')?.textContent).toBe('Brunoguest');
  });

  it('stops web watching, and says a new link has a new address', async () => {
    const { api } = await sharingInLounge();
    await createLink();
    fireEvent.click(dialog().getByRole('button', { name: 'Stop web watching' }));
    await settle();
    expect(api.requests.some((r) => r.method === 'DELETE' && r.path === '/watch-links/12')).toBe(
      true,
    );
    expect(dialog().getByRole('status').textContent).toBe(
      'Web watching has ended. A new link has a new address; the old one no longer works.',
    );
    expect(dialog().queryByLabelText('Link for guests')).toBeNull();
    expect(dialog().getByRole('button', { name: 'Create link' })).toBeTruthy();
  });

  it('says why the link could not be created', async () => {
    await sharingInLounge({
      answer: server(() => ({ status: 409, body: { error: 'not_sharing' } })),
    });
    await createLink();
    expect(dialog().getByRole('alert').textContent).toBe(
      'The server doesn’t see your share yet. Try again in a moment.',
    );
  });

  it('says in the sharing note when the link was lost, until the dialog is seen', async () => {
    const { services } = await sharingInLounge();
    await createLink();
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    await act(async () => services.watchRooms.last.events.ended('lost'));
    await settle();
    expect(panel().getByText(/its connection was lost/)).toBeTruthy();
    fireEvent.click(invite());
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(panel().queryByText(/its connection was lost/)).toBeNull();
  });

  it('adds the guests to a strained share’s note, and how to lighten them', async () => {
    const { room, services } = await sharingInLounge();
    await createLink();
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    room.shareReport = () =>
      Promise.resolve([{ type: 'outbound-rtp', kind: 'video', qualityLimitationReason: 'cpu' }]);
    for (let sample = 0; sample < 6; sample += 1) {
      await act(async () => services.clock.advance(4_000));
      await settle();
    }
    expect(panel().getByText(/stopping web watching lightens the load/)).toBeTruthy();
  });
});

describe('what the invitation says for each share', () => {
  it('names one application whose sound guests hear, and waits while creating', async () => {
    let answer: (value: Answer) => void = () => undefined;
    const chat = await joinLounge({
      media: ['voice', 'screenShare', 'watchLinks'],
      answer: server(() => new Promise<Answer>((resolve) => (answer = resolve))),
    });
    chat.room.tracks = { video: VIDEO, audio: VIDEO };
    const capture = chat.services.bridge.capture;
    capture.pick.mockResolvedValue({
      ok: true,
      audio: 'app',
      app: 'Hades II',
      quality: 'standard',
    });
    fireEvent.click(panel().getByRole('button', { name: 'Share your screen' }));
    await settle();
    fireEvent.click(invite());
    const sound = dialog().getByRole('switch', { name: 'Guests hear Hades II' });
    expect(sound).toHaveProperty('checked', true);
    fireEvent.click(dialog().getByRole('switch', { name: 'Send guests the full quality' }));
    expect(dialog().getByText('Your shared screen, at the quality you share it.')).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Create link' }));
    await settle();
    expect(dialog().getByRole('button', { name: 'Creating the link…' })).toHaveProperty(
      'disabled',
      true,
    );
    await act(async () => answer({ status: 200, body: LINK }));
    await settle();
    expect(dialog().getByLabelText('Link for guests')).toBeTruthy();
    expect(dialog().queryByRole('switch', { name: 'Send guests the full quality' })).toBeNull();
  });

  it('says guests won’t hear a member who may only listen, nor a share without sound', async () => {
    const chat = await joinLounge({
      media: ['voice', 'screenShare', 'watchLinks'],
      answer: (request) =>
        request.path === '/channels/5/voice-token'
          ? {
              status: 200,
              body: { token: 'lk', expiresAt: 2 ** 40, identity: '1', sources: ['screenShare'] },
            }
          : undefined,
    });
    chat.room.tracks = { video: VIDEO };
    fireEvent.click(panel().getByRole('button', { name: 'Share your screen' }));
    await settle();
    fireEvent.click(invite());
    expect(
      dialog().getByText('You can only listen in voice, so guests won’t hear your microphone.'),
    ).toBeTruthy();
    expect(dialog().getByText('No sound from your share: it carries none.')).toBeTruthy();
  });
});

describe('a share open to browser guests', () => {
  it('is marked for everyone in the channel list and the voice view', async () => {
    const bruno = { ...inLounge(2, { screen: true }), webGuests: 3 };
    await joinLounge({ voice: [bruno] });
    const label = 'Also open to browser guests: 3 watching';
    expect(
      within(sidebar().getByText(label).closest('li') as HTMLElement).getByText('On the web · 3'),
    ).toBeTruthy();
    const card = voiceView().getByText(label).closest('li') as HTMLElement;
    expect(within(card).getByText('Bruno')).toBeTruthy();
    expect(within(card).getByText('On the web · 3')).toBeTruthy();
  });

  it('marks the member’s own card from what the server says', async () => {
    const { push } = await joinLounge();
    await push({
      type: 'voiceUpdated',
      voiceState: { ...inLounge(1, { screen: true }), webGuests: 0 },
    });
    const card = voiceView().getByText('Ana').closest('li') as HTMLElement;
    expect(within(card).getByText('On the web · 0')).toBeTruthy();
  });

  it('is in Portuguese too', async () => {
    const bruno = { ...inLounge(2, { screen: true }), webGuests: 1 };
    await joinLounge({ voice: [bruno], locale: 'pt-BR' });
    expect(screen.getAllByText('Na web · 1')).toHaveLength(2);
    const label = 'Também aberta a visitantes no navegador: 1 assistindo';
    expect(screen.getAllByText(label)).toHaveLength(2);
  });
});

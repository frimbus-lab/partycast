import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { volumeKey } from '../../shared/settings';
import { type ChatFixture, connectChat, settle } from '../test-support/chat';

const LOUNGE = build('Channel', { id: 5, name: 'Lounge', kind: 'voice', position: 1 });
const BRUNO_IN_LOUNGE = {
  memberId: 2,
  channelId: 5,
  selfMute: true,
  selfDeaf: false,
  video: false,
  screen: false,
};

function withVoice(fixture: ChatFixture = {}) {
  const general = build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 });
  return connectChat({
    channels: [general, LOUNGE],
    media: ['voice'],
    voice: [BRUNO_IN_LOUNGE],
    answer: ({ path }) =>
      path === '/channels/5/voice-token'
        ? {
            status: 200,
            body: { token: 'lk', expiresAt: 2 ** 40, identity: '1', sources: ['microphone'] },
          }
        : undefined,
    ...fixture,
  });
}

const voiceSection = () => screen.getByRole('region', { name: 'Voice channels' });

async function joinLounge() {
  fireEvent.click(screen.getByRole('button', { name: /^Join Lounge/ }));
  await settle();
}

describe('voice channels', () => {
  it('are hidden on a server that does not offer voice', async () => {
    await withVoice({ media: [] });
    expect(screen.queryByRole('region', { name: 'Voice channels' })).toBeNull();
    expect(screen.queryByText('Lounge')).toBeNull();
  });

  it('show who is in each, with their switches, as the server tells', async () => {
    const { push } = await withVoice();
    const lounge = within(voiceSection());
    expect(lounge.getByRole('button', { name: 'Join Lounge, 1 person' })).toBeTruthy();
    expect(lounge.getByText('Bruno')).toBeTruthy();
    expect(lounge.getByText('Muted')).toBeTruthy();
    await push({ type: 'voiceUpdated', voiceState: { ...BRUNO_IN_LOUNGE, selfDeaf: true } });
    expect(lounge.getByText('Deafened')).toBeTruthy();
    await push({ type: 'voiceLeft', memberId: 2, channelId: 5 });
    expect(lounge.queryByText('Bruno')).toBeNull();
  });

  it('join with a token, then show the panel, who speaks and the switches', async () => {
    const { services, api } = await withVoice();
    await joinLounge();
    expect(
      api.requests.some((r) => r.method === 'POST' && r.path === '/channels/5/voice-token'),
    ).toBe(true);
    const room = services.rooms.last;
    expect(room.connect).toHaveBeenCalledWith('https://amigos.example.com', 'lk');
    const panel = within(screen.getByRole('region', { name: 'Voice' }));
    expect(panel.getByText('Voice connected')).toBeTruthy();
    expect(panel.getByText('Lounge · Os Amigos')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lounge, you are here, 1 person' })).toBeTruthy();
    const name = () => document.querySelector('[data-voice-member="2"] .voice-member__name');
    expect(name()?.textContent).toBe('Bruno');
    await act(async () => room.events.speakers(['2']));
    // Screen readers find "speaking" in the row; the name on screen stays as it was.
    expect(screen.getByRole('button', { name: /^Bruno, speaking/ })).toBeTruthy();
    expect(name()?.firstChild?.textContent).toBe('Bruno');
    expect(within(name() as HTMLElement).getByText(', speaking').className).toBe('visually-hidden');
    await act(async () => room.events.speakers([]));
    expect(name()?.textContent).toBe('Bruno');
  });

  it('mute, deafen and leave from the panel, telling the server', async () => {
    const { services, socket } = await withVoice();
    await joinLounge();
    const panel = within(screen.getByRole('region', { name: 'Voice' }));
    fireEvent.click(panel.getByRole('button', { name: 'Mute' }));
    expect(socket.sent.at(-1)).toEqual({ type: 'voice', selfMute: true, selfDeaf: false });
    fireEvent.click(panel.getByRole('button', { name: 'Deafen' }));
    expect(socket.sent.at(-1)).toEqual({ type: 'voice', selfMute: true, selfDeaf: true });
    expect(panel.getByRole('button', { name: 'Deafen' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(panel.getByRole('button', { name: 'Leave voice' }));
    await settle();
    expect(services.rooms.last.disconnect).toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Voice' })).toBeNull();
  });

  it('leave when the server no longer offers voice, as a new sign-in can say', async () => {
    const { services } = await withVoice();
    await joinLounge();
    expect(services.voice.getView().phase).toBe('connected');
    const connection = services.connections.get('https://amigos.example.com');
    act(() => connection?.voiceWithdrawn());
    await settle();
    expect(services.voice.getView()).toMatchObject({ phase: 'idle', channel: undefined });
    expect(services.rooms.last.disconnect).toHaveBeenCalled();
  });

  it('a server that stopped offering voice hides it and says why', async () => {
    await withVoice({
      answer: ({ path }) =>
        path === '/channels/5/voice-token'
          ? { status: 403, body: { error: 'feature_disabled', message: '' } }
          : undefined,
    });
    await joinLounge();
    expect(screen.queryByRole('region', { name: 'Voice channels' })).toBeNull();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('This server doesn’t offer voice anymore.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('set how loud someone plays, kept by server and member', async () => {
    const { services } = await withVoice();
    fireEvent.click(screen.getByRole('button', { description: 'Volume for Bruno' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Volume for Bruno' }));
    const slider = dialog.getByRole('slider');
    fireEvent.change(slider, { target: { value: '150' } });
    await settle();
    expect(dialog.getByText('150%')).toBeTruthy();
    expect(services.settings.get().voice.volumes).toEqual({});
    fireEvent.pointerUp(slider);
    await settle();
    expect(services.settings.get().voice.volumes).toEqual({ [volumeKey('pc1-x', 2)]: 150 });
    expect(dialog.getByText('150%')).toBeTruthy();
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    await settle();
    fireEvent.click(dialog.getByRole('button', { name: 'Reset to 100%' }));
    await settle();
    expect(services.settings.get().voice.volumes).toEqual({});
    fireEvent.click(dialog.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('let admins create voice channels, and rename or delete one from its menu', async () => {
    const { api } = await withVoice({ answer: () => undefined });
    fireEvent.click(screen.getByRole('button', { name: 'Create a voice channel' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Create a voice channel' }));
    fireEvent.change(dialog.getByLabelText('Channel name'), { target: { value: 'Jogos' } });
    api.answer(({ path, method }) =>
      method === 'POST' && path === '/channels'
        ? { status: 201, body: build('Channel', { id: 9, name: 'Jogos', kind: 'voice' }) }
        : undefined,
    );
    fireEvent.click(dialog.getByRole('button', { name: 'Create channel' }));
    await settle();
    expect(api.requests.at(-1)?.body).toEqual({ name: 'Jogos', kind: 'voice' });
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Join Lounge/ }));
    const menu = within(screen.getByRole('menu'));
    expect(menu.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Rename channel',
      'Delete channel',
    ]);
    fireEvent.click(menu.getByRole('menuitem', { name: 'Delete channel' }));
    expect(screen.getByRole('alertdialog', { name: 'Delete Lounge?' }).textContent).toContain(
      'Everyone in Lounge is disconnected.',
    );
  });
});

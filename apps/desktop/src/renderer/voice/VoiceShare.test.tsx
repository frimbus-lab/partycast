import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TitleBar } from '../app/TitleBar';
import { type ChatFixture, connectChat, settle } from '../test-support/chat';
import { renderWith } from '../test-support/render';

const LOUNGE = build('Channel', { id: 5, name: 'Lounge', kind: 'voice', position: 1 });
const voiceState = (memberId: number, screen = false) => ({
  memberId,
  channelId: 5,
  selfMute: false,
  selfDeaf: false,
  video: false,
  screen,
});
const SOURCES = ['microphone', 'screenShare', 'screenShareAudio'];

async function inLounge(fixture: ChatFixture = {}, sources = SOURCES) {
  const general = build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 });
  const chat = await connectChat({
    channels: [general, LOUNGE],
    media: ['voice', 'screenShare'],
    voice: [voiceState(2, true)],
    answer: ({ path }) =>
      path === '/channels/5/voice-token'
        ? { status: 200, body: { token: 'lk', expiresAt: 2 ** 40, identity: '1', sources } }
        : undefined,
    ...fixture,
  });
  fireEvent.click(screen.getByRole('button', { name: /^Join Lounge/ }));
  await settle();
  return { ...chat, room: chat.services.rooms.last };
}

const panel = () => within(screen.getByRole('region', { name: 'Voice' }));

describe('sharing a screen from the voice panel', () => {
  it('shares through the picker, says so, changes quality and stops', async () => {
    const { services, room } = await inLounge();
    fireEvent.click(panel().getByRole('button', { name: 'Share your screen' }));
    await settle();
    expect(services.bridge.capture.pick).toHaveBeenCalledWith({ audio: true });
    expect(room.setScreenShare).toHaveBeenCalledWith({ audio: false, bitrate: 8_000_000 });
    expect(panel().getByText('You are sharing your screen')).toBeTruthy();
    fireEvent.change(panel().getByLabelText('Quality'), { target: { value: 'high' } });
    expect(room.setShareBitrate).toHaveBeenCalledWith(12_000_000);
    fireEvent.click(panel().getByRole('button', { name: 'Stop sharing' }));
    await settle();
    expect(room.setScreenShare).toHaveBeenLastCalledWith(undefined);
    expect(panel().queryByText('You are sharing your screen')).toBeNull();
  });

  it('shows the share and Stop in the title bar, reachable even when the rest is inert', async () => {
    const { services, room } = await inLounge();
    fireEvent.click(panel().getByRole('button', { name: 'Share your screen' }));
    await settle();
    const { container } = renderWith(<TitleBar mac={false} inert />, 'en', services);
    const banner = within(container);
    expect(banner.getByText('Sharing your screen')).toBeTruthy();
    const stop = banner.getByRole('button', { name: 'Stop sharing' });
    expect(stop.closest('[inert]')).toBeNull();
    expect(banner.getByRole('button', { name: 'Keyboard shortcuts' }).hasAttribute('inert')).toBe(
      true,
    );
    fireEvent.click(stop);
    await settle();
    expect(room.setScreenShare).toHaveBeenLastCalledWith(undefined);
    expect(banner.queryByText('Sharing your screen')).toBeNull();
  });

  it('is not offered without the token’s screen source, nor while four already share', async () => {
    await inLounge({}, ['microphone']);
    expect(panel().queryByRole('button', { name: 'Share your screen' })).toBeNull();
  });

  it('is off while four members of the channel already share', async () => {
    const sharing = [2, 3, 4, 6].map((id) => voiceState(id, true));
    await inLounge({ voice: sharing });
    const share = panel().getByRole('button', { name: 'Share your screen' });
    expect(share).toHaveProperty('disabled', true);
    expect(share.getAttribute('title')).toBe('Four people are already sharing in this channel');
  });

  it('says when the share is starting, and when it fails', async () => {
    const { services, room } = await inLounge();
    let answer: (value: { ok: false; reason: 'unavailable' }) => void = () => undefined;
    services.bridge.capture.pick.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(panel().getByRole('button', { name: 'Share your screen' }));
    expect(panel().getByText('Starting your share…')).toBeTruthy();
    await act(async () => answer({ ok: false, reason: 'unavailable' }));
    expect(screen.getByRole('alert').textContent).toContain(
      'There is no screen or window to share.',
    );
    expect(room.setScreenShare).not.toHaveBeenCalled();
  });
});

describe('watching screen shares', () => {
  it('marks who shares, and watches their share on the stage, tiled or focused', async () => {
    const { room } = await inLounge({ voice: [voiceState(2, true), voiceState(3, true)] });
    expect(screen.getAllByTitle('Sharing their screen')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Watch/ })).toBeNull();
    await act(async () => room.events.shares(['2', '3']));
    fireEvent.click(screen.getByRole('button', { name: 'Watch Bruno’s screen' }));
    const stage = within(screen.getByRole('main', { name: 'Screens and cameras' }));
    const video = stage.getByLabelText('Bruno’s screen');
    expect(room.shown.get('screen:2')).toBe(video);
    expect(stage.getByText('Waiting for the picture…')).toBeTruthy();
    fireEvent.playing(video);
    expect(stage.queryByText('Waiting for the picture…')).toBeNull();
    fireEvent.click(stage.getByRole('button', { name: 'Focus on Bruno’s screen' }));
    expect(video.closest('li')?.className).toContain('video-tile--focused');
    fireEvent.click(stage.getByRole('button', { name: 'Show all' }));
    expect(video.closest('li')?.className).not.toContain('video-tile--focused');
    fireEvent.click(stage.getByRole('button', { name: 'Back to chat' }));
    expect(screen.queryByRole('main', { name: 'Screens and cameras' })).toBeNull();
    expect(room.shown.has('screen:2')).toBe(false);
  });

  it('stops watching a share that ends', async () => {
    const { room } = await inLounge();
    await act(async () => room.events.shares(['2']));
    fireEvent.click(screen.getByRole('button', { name: 'Watch Bruno’s screen' }));
    const stage = within(screen.getByRole('main', { name: 'Screens and cameras' }));
    fireEvent.click(stage.getByRole('button', { name: 'Stop watching Bruno’s screen' }));
    expect(screen.queryByRole('main', { name: 'Screens and cameras' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Watch Bruno’s screen' }));
    await act(async () => room.events.shares([]));
    expect(screen.queryByRole('main', { name: 'Screens and cameras' })).toBeNull();
  });
});

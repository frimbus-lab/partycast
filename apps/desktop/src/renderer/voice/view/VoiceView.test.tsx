import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { settle } from '../../test-support/chat';
import { inLounge, joinLounge, panel, sidebar, voiceView } from '../../test-support/lounge';
import { WATCH_GRACE_MS } from '../videos';
import { centredStart } from './ParticipantGrid';

describe('the voice view', () => {
  it('opens on joining, with everyone in the channel as cards, and goes back to chat', async () => {
    await joinLounge();
    const grid = within(voiceView().getByRole('list', { name: 'People in Lounge' }));
    expect(grid.getAllByRole('listitem').map((card) => card.textContent)).toEqual([
      expect.stringContaining('Ana · you'),
      expect.stringContaining('Bruno'),
    ]);
    expect(screen.queryByRole('complementary', { name: /Members/ })).toBeNull();
    fireEvent.click(voiceView().getByRole('button', { name: 'Back to chat' }));
    expect(screen.queryByRole('main', { name: 'Voice view' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Message #general' })).toBeTruthy();
    const open = panel().getByRole('button', { name: 'Voice view' });
    expect(open.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(open);
    expect(voiceView().getByText('Lounge')).toBeTruthy();
    expect(open.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(open);
    expect(screen.queryByRole('main', { name: 'Voice view' })).toBeNull();
  });

  it('shows what is watched again from LIVE after going back to chat, still watching it', async () => {
    const { room } = await joinLounge();
    await act(async () => room.events.shares(['2']));
    fireEvent.click(voiceView().getByRole('button', { name: 'Watch Bruno’s screen' }));
    fireEvent.click(voiceView().getByRole('button', { name: 'Back to chat' }));
    expect(room.shown.has('screen:2')).toBe(false);
    const live = sidebar().getByRole('button', { name: 'Watch Bruno’s screen' });
    expect(live.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(live);
    expect(room.shown.has('screen:2')).toBe(true);
    expect(
      sidebar()
        .getByRole('button', { name: 'Stop watching Bruno’s screen' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('shows each member’s picture on this server, in the cards and the channel list', async () => {
    await joinLounge();
    await act(settle);
    const picture = (element: HTMLElement | null | undefined) =>
      element?.querySelector('img.chip--picture')?.getAttribute('src');
    expect(picture(voiceView().getByText('Bruno').closest('li'))).toBe('blob:picture');
    expect(picture(sidebar().getByText('Bruno').closest('li'))).toBe('blob:picture');
  });

  it('rings whoever speaks, and shows their switches', async () => {
    const { room, push } = await joinLounge();
    await act(async () => room.events.speakers(['2']));
    await push({ type: 'voiceUpdated', voiceState: { ...inLounge(2), selfMute: true } });
    const bruno = voiceView().getByText('Bruno').closest('li');
    expect(bruno?.getAttribute('data-speaking')).toBe('true');
    expect(bruno?.textContent).toContain(', speaking');
    expect(within(bruno as HTMLElement).getByTitle('Muted')).toBeTruthy();
  });

  it('shows a camera that is on in its card, subscribed while shown', async () => {
    const { room } = await joinLounge({ voice: [inLounge(2, { video: true })] });
    await act(async () => room.events.cameras(['2']));
    const camera = voiceView().getByLabelText('Bruno’s camera');
    expect(room.shown.get('camera:2')).toBe(camera);
    fireEvent.click(voiceView().getByRole('button', { name: 'Back to chat' }));
    expect(room.shown.has('camera:2')).toBe(false);
  });

  it('goes back to chat when a text channel is chosen', async () => {
    await joinLounge();
    fireEvent.click(screen.getByRole('button', { name: /^general/ }));
    expect(screen.queryByRole('main', { name: 'Voice view' })).toBeNull();
  });
});

describe('watching streams', () => {
  it('watches a share from LIVE in the sidebar or the card, nothing by itself', async () => {
    const { room } = await joinLounge();
    await act(async () => room.events.shares(['2']));
    expect(room.watchVideo).not.toHaveBeenCalled();
    fireEvent.click(voiceView().getByRole('button', { name: 'Back to chat' }));
    fireEvent.click(sidebar().getByRole('button', { name: 'Watch Bruno’s screen' }));
    const streams = within(voiceView().getByRole('list', { name: 'Watching 1 video' }));
    expect(room.shown.get('screen:2')).toBe(streams.getByLabelText('Bruno’s screen'));
    fireEvent.click(streams.getByRole('button', { name: 'Stop watching Bruno’s screen' }));
    expect(room.shown.has('screen:2')).toBe(false);
    fireEvent.click(voiceView().getByRole('button', { name: 'Watch Bruno’s screen' }));
    expect(room.shown.has('screen:2')).toBe(true);
  });

  it('tiles streams, focuses one over thumbnails, and Escape goes back to the grid', async () => {
    const { room } = await joinLounge();
    await act(async () => room.events.shares(['2', '3']));
    fireEvent.click(sidebar().getByRole('button', { name: 'Watch Bruno’s screen' }));
    fireEvent.click(voiceView().getByRole('button', { name: 'Watch Member 3’s screen' }));
    const stage = voiceView().getByRole('list', { name: 'Watching 2 videos' });
    const tile = (key: string) => stage.querySelector(`[data-video="${key}"]`);
    const brunoVideo = within(stage).getByLabelText('Bruno’s screen');
    fireEvent.click(within(stage).getByRole('button', { name: 'Focus on Bruno’s screen' }));
    expect(tile('screen:2')?.getAttribute('data-layout')).toBe('focused');
    expect(tile('screen:3')?.getAttribute('data-layout')).toBe('thumbnail');
    expect(within(stage).getByLabelText('Bruno’s screen')).toBe(brunoVideo);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(tile('screen:2')?.getAttribute('data-layout')).toBe('tile');
    fireEvent.click(within(stage).getByRole('button', { name: 'Focus on Member 3’s screen' }));
    fireEvent.click(within(stage).getByRole('button', { name: 'Back to the grid' }));
    expect(stage.getAttribute('data-focused')).toBe('false');
  });

  it('refuses a fifth video with the reason, until dismissed', async () => {
    const { room } = await joinLounge();
    await act(async () => room.events.shares(['2', '3', '4', '5', '6']));
    fireEvent.click(sidebar().getByRole('button', { name: 'Watch Bruno’s screen' }));
    for (const id of [3, 4, 5]) {
      fireEvent.click(voiceView().getByRole('button', { name: `Watch Member ${id}’s screen` }));
    }
    const fifth = voiceView().getByRole('button', { name: 'Watch Member 6’s screen' });
    expect(fifth.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(fifth);
    const note = voiceView().getByText(/You can watch up to 4 videos at once/, { selector: 'p' });
    expect(room.shown.has('screen:6')).toBe(false);
    fireEvent.click(within(note).getByRole('button', { name: 'Dismiss' }));
    expect(voiceView().queryByText(/You can watch up to 4 videos/, { selector: 'p' })).toBeNull();
  });

  it('mutes and sets the volume of one share, with a MUTED badge', async () => {
    const { room } = await joinLounge();
    await act(async () => {
      room.events.shares(['2']);
      room.events.audible(['2']);
    });
    fireEvent.click(sidebar().getByRole('button', { name: 'Watch Bruno’s screen' }));
    const mute = voiceView().getByRole('button', { name: 'Mute Bruno’s screen' });
    fireEvent.click(mute);
    expect(mute.getAttribute('aria-pressed')).toBe('true');
    expect(voiceView().getByText('MUTED')).toBeTruthy();
    expect(room.setStreamVolume).toHaveBeenLastCalledWith('2', 0);
    fireEvent.click(mute);
    fireEvent.change(voiceView().getByRole('slider', { name: 'Volume of Bruno’s screen' }), {
      target: { value: '40' },
    });
    expect(room.setStreamVolume).toHaveBeenLastCalledWith('2', 0.4);
  });

  it('says when a share has no sound', async () => {
    const { room } = await joinLounge();
    await act(async () => room.events.shares(['2']));
    fireEvent.click(sidebar().getByRole('button', { name: 'Watch Bruno’s screen' }));
    expect(voiceView().getByText('Bruno’s screen has no sound')).toBeTruthy();
    expect(voiceView().queryByRole('button', { name: 'Mute Bruno’s screen' })).toBeNull();
  });

  it('drops a share that ends, back to the people', async () => {
    const { room } = await joinLounge();
    await act(async () => room.events.shares(['2']));
    fireEvent.click(sidebar().getByRole('button', { name: 'Watch Bruno’s screen' }));
    await act(async () => {
      room.events.ended('2', 'screen');
      room.events.shares([]);
    });
    expect(room.shown.has('screen:2')).toBe(false);
    expect(voiceView().getByRole('list', { name: 'People in Lounge' })).toBeTruthy();
  });

  it('keeps a share whose sharer left waiting for the picture, until its grace runs out', async () => {
    const { room, services } = await joinLounge();
    await act(async () => room.events.shares(['2']));
    fireEvent.click(sidebar().getByRole('button', { name: 'Watch Bruno’s screen' }));
    const tile = () => voiceView().getByRole('list', { name: 'Watching 1 video' }).firstChild;
    const video = room.shown.get('screen:2');
    act(() => void video?.dispatchEvent(new Event('playing')));
    expect(voiceView().queryByText('Waiting for the picture…')).toBeNull();
    await act(async () => room.events.shares([]));
    expect(voiceView().getByText('Waiting for the picture…')).toBeTruthy();
    expect(tile()).toHaveProperty('dataset.away', 'true');
    await act(async () => room.events.shares(['2']));
    expect(room.shown.get('screen:2')).toBe(video);
    expect(voiceView().getByText('Waiting for the picture…')).toBeTruthy();
    act(() => void video?.dispatchEvent(new Event('playing')));
    expect(voiceView().queryByText('Waiting for the picture…')).toBeNull();
    await act(async () => room.events.shares([]));
    act(() => services.clock.advance(WATCH_GRACE_MS));
    expect(room.shown.has('screen:2')).toBe(false);
    expect(voiceView().getByRole('list', { name: 'People in Lounge' })).toBeTruthy();
  });

  it('shows how a stream arrives, from its statistics', async () => {
    const { room, services } = await joinLounge();
    await act(async () => room.events.shares(['2']));
    const entry = (bytes: number, timestamp: number) => [
      {
        type: 'inbound-rtp',
        kind: 'video',
        bytesReceived: bytes,
        timestamp,
        frameWidth: 1280,
        frameHeight: 720,
      },
    ];
    room.videoReports = new Map([['screen:2', entry(0, 0)]]);
    fireEvent.click(sidebar().getByRole('button', { name: 'Watch Bruno’s screen' }));
    await settle();
    room.videoReports = new Map([['screen:2', entry(1_000_000, 2000)]]);
    await act(async () => services.clock.advance(2000));
    await settle();
    const quality = voiceView().getByRole('button', { name: 'Connection of Bruno’s screen: good' });
    fireEvent.click(quality);
    expect(quality.getAttribute('aria-expanded')).toBe('true');
    expect(voiceView().getByText('4 Mbps')).toBeTruthy();
    expect(voiceView().getByText('1280 × 720')).toBeTruthy();
  });
});

describe('the dock and the preview', () => {
  it('has the voice controls, and opens the voice settings', async () => {
    const { services } = await joinLounge();
    const dock = within(voiceView().getByRole('group', { name: 'Voice controls' }));
    fireEvent.click(dock.getByRole('button', { name: 'Mute' }));
    expect(dock.getByRole('button', { name: 'Mute' }).getAttribute('aria-pressed')).toBe('true');
    expect(panel().getByRole('button', { name: 'Mute' }).getAttribute('aria-pressed')).toBe('true');
    expect(dock.getByRole('button', { name: 'Share your screen' })).toBeTruthy();
    expect(dock.getByRole('button', { name: 'Turn on camera' })).toBeTruthy();
    fireEvent.click(dock.getByRole('button', { name: 'Voice settings' }));
    expect(services.overlays.get()).toEqual({ kind: 'settings', section: 'voice' });
  });

  it('leaves voice from the dock, its last control', async () => {
    const { room } = await joinLounge();
    const group = voiceView().getByRole('group', { name: 'Voice controls' });
    const buttons = within(group).getAllByRole('button');
    const leave = within(group).getByRole('button', { name: 'Leave voice' });
    expect(buttons.at(-1)).toBe(leave);
    fireEvent.click(leave);
    await settle();
    expect(room.disconnect).toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: 'Voice controls' })).toBeNull();
  });

  it('switches the microphone from the dock, as the settings would', async () => {
    const { services, room } = await joinLounge();
    services.media.plug([
      { kind: 'microphone', deviceId: 'usb', label: 'USB microphone' },
      { kind: 'speaker', deviceId: 'hdmi', label: 'Monitor' },
    ]);
    const dock = within(voiceView().getByRole('group', { name: 'Voice controls' }));
    fireEvent.click(dock.getByRole('button', { name: 'Choose a microphone' }));
    await settle();
    const menu = within(screen.getByRole('menu', { name: 'Choose a microphone' }));
    expect(
      menu.getByRole('menuitemradio', { name: 'System default' }).getAttribute('aria-checked'),
    ).toBe('true');
    expect(menu.queryByRole('menuitemradio', { name: 'Monitor' })).toBeNull();
    fireEvent.click(menu.getByRole('menuitemradio', { name: 'USB microphone' }));
    await settle();
    expect(services.settings.get().devices.microphone).toEqual({
      id: 'usb',
      label: 'USB microphone',
    });
    expect(room.switchDevice).toHaveBeenCalledWith('microphone', 'usb');
  });

  it('previews the member’s own share, silent, and hides it', async () => {
    const { room } = await joinLounge();
    fireEvent.click(panel().getByRole('button', { name: 'Share your screen' }));
    await settle();
    const preview = within(voiceView().getByRole('complementary', { name: 'Your screen' }));
    const video = preview.getByLabelText('Your screen') as HTMLVideoElement;
    expect(room.sharePreviews.has(video)).toBe(true);
    expect(video.muted).toBe(true);
    fireEvent.click(preview.getByRole('button', { name: 'Hide preview' }));
    expect(room.sharePreviews.size).toBe(0);
    expect(voiceView().queryByRole('complementary', { name: 'Your screen' })).toBeNull();
    fireEvent.click(voiceView().getByRole('button', { name: 'Show preview' }));
    expect(room.sharePreviews.size).toBe(1);
  });
});

describe('who watches the member’s share', () => {
  it('shows nobody at first, then who says they watch, and forgets who leaves', async () => {
    const { room } = await joinLounge();
    fireEvent.click(panel().getByRole('button', { name: 'Share your screen' }));
    await settle();
    await act(async () => room.events.sharing(true));
    expect(panel().getByText('Nobody is watching yet')).toBeTruthy();
    const watching = new TextEncoder().encode(
      JSON.stringify({ v: 1, type: 'watch-state', watching: ['1'] }),
    );
    await act(async () => room.events.data('2', watching));
    expect(panel().getByText('1 watching')).toBeTruthy();
    expect(panel().getByText('Bruno')).toBeTruthy();
    await act(async () => room.events.departed('2'));
    expect(panel().getByText('Nobody is watching yet')).toBeTruthy();
  });
});

describe('the people grid', () => {
  it('centres an incomplete last row on the half columns', () => {
    // Five in three columns: the last two start one half column in.
    expect([0, 1, 2, 3, 4].map((index) => centredStart(index, 5, 3))).toEqual([
      undefined,
      undefined,
      undefined,
      2,
      undefined,
    ]);
    // Three in two columns: the last one starts half a card in; a full grid moves nothing.
    expect(centredStart(2, 3, 2)).toBe(2);
    expect([0, 1, 2, 3].map((index) => centredStart(index, 4, 2))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(centredStart(0, 1, 1)).toBeUndefined();
  });
});

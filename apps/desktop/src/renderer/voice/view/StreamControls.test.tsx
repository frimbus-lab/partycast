import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { settle } from '../../test-support/chat';
import { joinLounge, sidebar, voiceView } from '../../test-support/lounge';

/** A document whose full screen the test drives, as the browser would. */
function fakeFullscreen() {
  let element: Element | null = null;
  const change = () => document.dispatchEvent(new Event('fullscreenchange'));
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element });
  const request = vi.fn(function (this: Element) {
    element = this;
    change();
    return Promise.resolve();
  });
  const exit = vi.fn(() => {
    element = null;
    change();
    return Promise.resolve();
  });
  Object.assign(HTMLElement.prototype, { requestFullscreen: request });
  Object.assign(document, { exitFullscreen: exit });
  return { request, exit, leaveByEscape: () => exit() };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const property of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) {
    Reflect.deleteProperty(document, property);
  }
  Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
});

async function watchingTwo() {
  const lounge = await joinLounge();
  await act(async () => lounge.room.events.shares(['2', '3']));
  fireEvent.click(sidebar().getByRole('button', { name: 'Watch Bruno’s screen' }));
  fireEvent.click(voiceView().getByRole('button', { name: 'Watch Member 3’s screen' }));
  const stage = voiceView().getByRole('list', { name: 'Watching 2 videos' });
  const tile = (key: string) => stage.querySelector(`[data-video="${key}"]`);
  return { ...lounge, stage: within(stage), tile };
}

describe('full screen', () => {
  it('fills the screen with the tile, follows the document, and comes back focused', async () => {
    const fullscreen = fakeFullscreen();
    const { stage, tile } = await watchingTwo();
    fireEvent.click(stage.getByRole('button', { name: 'Watch Bruno’s screen full screen' }));
    expect(fullscreen.request.mock.contexts[0]).toBe(tile('screen:2'));
    expect(tile('screen:2')?.getAttribute('data-layout')).toBe('focused');
    expect(stage.queryByRole('button', { name: /^Focus on Bruno/ })).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(fullscreen.exit).not.toHaveBeenCalled();
    act(() => void fullscreen.leaveByEscape());
    expect(stage.getByRole('button', { name: 'Back to the grid' })).toBeTruthy();
    expect(tile('screen:2')?.getAttribute('data-layout')).toBe('focused');
  });

  it('leaves with its button, and when the stream in it ends', async () => {
    const fullscreen = fakeFullscreen();
    const { stage, room } = await watchingTwo();
    fireEvent.click(stage.getByRole('button', { name: 'Watch Bruno’s screen full screen' }));
    fireEvent.click(stage.getByRole('button', { name: 'Leave full screen' }));
    expect(fullscreen.exit).toHaveBeenCalledOnce();
    fireEvent.click(stage.getByRole('button', { name: 'Watch Bruno’s screen full screen' }));
    await act(async () => room.events.ended('2', 'screen'));
    expect(fullscreen.exit).toHaveBeenCalledTimes(2);
  });
});

describe('the stream bar', () => {
  it('shows nothing measured yet as dashes, and a strained downlink as a note', async () => {
    const { room, services, stage } = await watchingTwo();
    fireEvent.click(stage.getByRole('button', { name: 'Connection of Bruno’s screen: measuring' }));
    expect(stage.getAllByText('—')).toHaveLength(4);
    const pair = {
      type: 'candidate-pair',
      nominated: true,
      state: 'succeeded',
      availableIncomingBitrate: 1e6,
    };
    const report = (bytes: number, timestamp: number) => [
      pair,
      { type: 'inbound-rtp', kind: 'video', bytesReceived: bytes, timestamp, packetsLost: 0 },
    ];
    room.videoReports = new Map([
      ['screen:2', report(0, 0)],
      ['screen:3', report(0, 0)],
    ]);
    await settle();
    await act(async () => services.clock.advance(2000));
    await settle();
    room.videoReports = new Map([
      ['screen:2', report(2_000_000, 2000)],
      ['screen:3', report(2_000_000, 2000)],
    ]);
    await act(async () => services.clock.advance(2000));
    await settle();
    expect(voiceView().getByRole('status').textContent).toMatch(/2 videos at 16 Mbps/);
  });

  it('focuses a thumbnail, and stops watching from it', async () => {
    const { stage, room } = await watchingTwo();
    fireEvent.click(stage.getByRole('button', { name: 'Focus on Bruno’s screen' }));
    fireEvent.click(stage.getByRole('button', { name: 'Focus on Member 3’s screen' }));
    fireEvent.click(stage.getByRole('button', { name: 'Stop watching Bruno’s screen' }));
    await settle();
    expect(room.shown.has('screen:2')).toBe(false);
    expect(stage.getByRole('button', { name: 'Back to the grid' })).toBeTruthy();
  });
});

describe('a tile’s picture', () => {
  it('waits for the picture again when its track is replaced', async () => {
    const { tile } = await watchingTwo();
    const video = tile('screen:2')?.querySelector('video');
    const waiting = () =>
      within(tile('screen:2') as HTMLElement).queryByText('Waiting for the picture…');
    expect(waiting()).toBeTruthy();
    fireEvent.playing(video as HTMLVideoElement);
    expect(waiting()).toBeNull();
    fireEvent.emptied(video as HTMLVideoElement);
    expect(waiting()).toBeTruthy();
  });
});

describe('stopping a stream', () => {
  it('moves focus to the next stream’s Stop, or to the view once none is left', async () => {
    const { stage } = await watchingTwo();
    const remove = (name: string) => stage.getByRole('button', { name: `Stop watching ${name}` });
    remove('Bruno’s screen').focus();
    fireEvent.click(remove('Bruno’s screen'));
    expect(document.activeElement).toBe(remove('Member 3’s screen'));
    fireEvent.click(remove('Member 3’s screen'));
    expect(document.activeElement).toBe(screen.getByRole('main', { name: 'Voice view' }));
  });
});

describe('the dock’s device menu', () => {
  it('still opens when the devices cannot be listed, and opens the voice settings', async () => {
    const { services } = await joinLounge();
    services.media.list.mockRejectedValueOnce(new Error('no devices'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fireEvent.click(voiceView().getByRole('button', { name: 'Choose speakers' }));
    await settle();
    const menu = within(screen.getByRole('menu', { name: 'Choose speakers' }));
    expect(menu.getAllByRole('menuitemradio')).toHaveLength(1);
    fireEvent.click(menu.getByRole('menuitem', { name: 'Voice settings' }));
    expect(services.overlays.get()).toEqual({ kind: 'settings', section: 'voice' });
    expect(error).toHaveBeenCalled();
  });

  it('gives focus back on Escape, and closes on a second press of its button', async () => {
    await joinLounge();
    const button = voiceView().getByRole('button', { name: 'Choose a microphone' });
    fireEvent.click(button);
    await settle();
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Choose a microphone' }), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    await settle();
    fireEvent.mouseDown(button);
    fireEvent.click(button);
    await settle();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('cancels opening on a second press while the devices are still listed', async () => {
    await joinLounge();
    const button = voiceView().getByRole('button', { name: 'Choose a microphone' });
    fireEvent.click(button);
    fireEvent.click(button);
    await settle();
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(button);
    await settle();
    expect(screen.getByRole('menu', { name: 'Choose a microphone' })).toBeTruthy();
  });
});

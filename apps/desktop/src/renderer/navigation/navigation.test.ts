import { describe, expect, it, vi } from 'vitest';

import { Navigation } from './navigation';

const ORIGIN = 'https://amigos.example';

describe('navigation', () => {
  it('remembers the channel chosen on each server', () => {
    const navigation = new Navigation();
    const changed = vi.fn();
    navigation.subscribe(changed);
    navigation.select(ORIGIN, 3);
    expect(navigation.channel(ORIGIN)).toBe(3);
    expect(navigation.channel('https://other.example')).toBeUndefined();
    expect(changed).toHaveBeenCalledOnce();
  });

  it('opens a destination on its server, with a jump taken once by its channel', () => {
    const navigation = new Navigation();
    const opened = vi.fn();
    const stop = navigation.onOpen(opened);
    navigation.open({ origin: ORIGIN, channelId: 2, messageId: 9 });
    expect(opened).toHaveBeenCalledWith(ORIGIN);
    expect(navigation.channel(ORIGIN)).toBe(2);
    expect(navigation.hasJump({ origin: ORIGIN, channelId: 1 })).toBe(false);
    expect(navigation.takeJump({ origin: ORIGIN, channelId: 1 })).toBeUndefined();
    expect(navigation.hasJump({ origin: ORIGIN, channelId: 2 })).toBe(true);
    expect(navigation.takeJump({ origin: ORIGIN, channelId: 2 })).toBe(9);
    expect(navigation.takeJump({ origin: ORIGIN, channelId: 2 })).toBeUndefined();
    navigation.open({ origin: ORIGIN, channelId: 4 });
    expect(navigation.hasJump({ origin: ORIGIN, channelId: 4 })).toBe(false);
    stop();
    navigation.open({ origin: ORIGIN, channelId: 1 });
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it('knows the channel on screen', () => {
    const navigation = new Navigation();
    navigation.view({ origin: ORIGIN, channelId: 1 });
    expect(navigation.viewing()).toEqual({ origin: ORIGIN, channelId: 1 });
    navigation.view(undefined);
    expect(navigation.viewing()).toBeUndefined();
  });

  it('shows the voice view on a server until a channel is chosen or opened there', () => {
    const navigation = new Navigation();
    const changed = vi.fn();
    navigation.subscribe(changed);
    navigation.showVoice(ORIGIN, true);
    navigation.showVoice(ORIGIN, true);
    expect(navigation.voiceView(ORIGIN)).toBe(true);
    expect(navigation.voiceView('https://other.example')).toBe(false);
    expect(changed).toHaveBeenCalledOnce();
    navigation.select(ORIGIN, 3);
    expect(navigation.voiceView(ORIGIN)).toBe(false);
    navigation.showVoice(ORIGIN, true);
    navigation.open({ origin: ORIGIN, channelId: 2 });
    expect(navigation.voiceView(ORIGIN)).toBe(false);
    navigation.showVoice(ORIGIN, true);
    navigation.showVoice(ORIGIN, false);
    expect(navigation.voiceView(ORIGIN)).toBe(false);
  });
});

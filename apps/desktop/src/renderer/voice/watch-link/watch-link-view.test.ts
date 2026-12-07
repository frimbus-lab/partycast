import { describe, expect, it } from 'vitest';

import { SHARE_PRESETS } from '../shares';
import { MODEST_VIDEO, watchVideo } from './watch-encoding';
import { DEFAULT_CHOICES, guestsHearSound, watchUrl } from './watch-link-view';

describe('what guests receive', () => {
  it('hears one application’s sound by default, and the whole computer’s only when chosen', () => {
    expect(guestsHearSound('app', DEFAULT_CHOICES)).toBe(true);
    expect(guestsHearSound('app', { ...DEFAULT_CHOICES, appSound: false })).toBe(false);
    expect(guestsHearSound('system', DEFAULT_CHOICES)).toBe(false);
    expect(guestsHearSound('system', { ...DEFAULT_CHOICES, computerSound: true })).toBe(true);
    const everything = { ...DEFAULT_CHOICES, appSound: true, computerSound: true };
    expect(guestsHearSound('none', everything)).toBe(false);
  });

  it('gets 720p at 30 by default, and the share’s own preset when asked', () => {
    expect(watchVideo(false, SHARE_PRESETS.highest)).toBe(MODEST_VIDEO);
    expect(watchVideo(true, SHARE_PRESETS.high)).toEqual({
      width: 1920,
      height: 1080,
      frameRate: 60,
      bitrate: 12_000_000,
    });
  });

  it('opens the code in the fragment', () => {
    expect(watchUrl('https://amigos.example.com', 'abc')).toBe(
      'https://amigos.example.com/watch#abc',
    );
  });
});

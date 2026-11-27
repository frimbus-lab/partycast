import { describe, expect, it } from 'vitest';

import { NO_WATCH, shareAllowed, withFocus, withSharing, withWatching } from './shares';

const sharing = (...ids: number[]) => withSharing(NO_WATCH, new Set(ids));

describe('screen shares watched', () => {
  it('reads what a token lets the member share', () => {
    expect(shareAllowed({ sources: ['microphone', 'screenShare', 'screenShareAudio'] })).toEqual({
      allowed: true,
      audioAllowed: true,
    });
    expect(shareAllowed({ sources: ['screenShare'] })).toEqual({
      allowed: true,
      audioAllowed: false,
    });
    expect(shareAllowed({ sources: 'all' as never })).toEqual({
      allowed: false,
      audioAllowed: false,
    });
  });

  it('watches shares in the order chosen, only while they are shared', () => {
    let watch = withWatching(sharing(2, 3), 3, true);
    watch = withWatching(watch, 2, true);
    watch = withWatching(watch, 9, true);
    expect(watch.watching).toEqual([3, 2]);
    watch = withWatching(watch, 3, false);
    expect(watch.watching).toEqual([2]);
  });

  it('focuses one share, watching it, and shows all again', () => {
    let watch = withFocus(sharing(2, 3), 3);
    expect(watch).toMatchObject({ watching: [3], focused: 3 });
    expect(withFocus(watch, 9)).toBe(watch);
    watch = withWatching(watch, 2, true);
    expect(withFocus(watch, undefined)).toMatchObject({ watching: [3, 2], focused: undefined });
    expect(withWatching(watch, 3, false)).toMatchObject({ watching: [2], focused: undefined });
  });

  it('stops watching a share that ended', () => {
    const watch = withFocus(withWatching(sharing(2, 3), 2, true), 3);
    expect(withSharing(watch, new Set([2]))).toMatchObject({ watching: [2], focused: undefined });
  });
});

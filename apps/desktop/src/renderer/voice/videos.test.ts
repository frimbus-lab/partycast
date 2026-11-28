import { describe, expect, it } from 'vitest';

import { cameraAllowed } from './camera-control';
import { shareAllowed } from './shares';
import {
  NO_WATCH,
  parseVideoKey,
  videoKey,
  withAvailable,
  withFocus,
  withWatching,
} from './videos';

const publishing = (...ids: number[]) => withAvailable(NO_WATCH, 'screen', new Set(ids));

describe('what a token allows', () => {
  it('reads screen sharing, its audio and the camera from the sources', () => {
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
    expect(cameraAllowed({ sources: ['camera'] })).toBe(true);
    expect(cameraAllowed({ sources: ['microphone'] })).toBe(false);
    expect(cameraAllowed({ sources: 'all' as never })).toBe(false);
  });
});

describe('videos watched', () => {
  it('names videos by kind and member', () => {
    expect(videoKey('camera', 7)).toBe('camera:7');
    expect(parseVideoKey('camera:7')).toEqual({ kind: 'camera', memberId: 7 });
    expect(parseVideoKey('screen:2')).toEqual({ kind: 'screen', memberId: 2 });
  });

  it('keeps each kind apart when its publishers change', () => {
    const both = withAvailable(publishing(2), 'camera', new Set([2, 3]));
    expect([...both.available]).toEqual(['screen:2', 'camera:2', 'camera:3']);
    expect([...withAvailable(both, 'screen', new Set()).available]).toEqual([
      'camera:2',
      'camera:3',
    ]);
  });

  it('watches videos in the order chosen, only while they are published', () => {
    let watch = withWatching(publishing(2, 3), 'screen:3', true);
    watch = withWatching(watch, 'screen:2', true);
    watch = withWatching(watch, 'screen:9', true);
    expect(watch.watching).toEqual(['screen:3', 'screen:2']);
    watch = withWatching(watch, 'screen:3', false);
    expect(watch.watching).toEqual(['screen:2']);
  });

  it('focuses one video, watching it, and shows all again', () => {
    let watch = withFocus(publishing(2, 3), 'screen:3');
    expect(watch).toMatchObject({ watching: ['screen:3'], focused: 'screen:3' });
    expect(withFocus(watch, 'screen:9')).toBe(watch);
    watch = withWatching(watch, 'screen:2', true);
    expect(withFocus(watch, undefined)).toMatchObject({
      watching: ['screen:3', 'screen:2'],
      focused: undefined,
    });
    expect(withWatching(watch, 'screen:3', false)).toMatchObject({
      watching: ['screen:2'],
      focused: undefined,
    });
  });

  it('stops watching a video that ended', () => {
    const watch = withFocus(withWatching(publishing(2, 3), 'screen:2', true), 'screen:3');
    expect(withAvailable(watch, 'screen', new Set([2]))).toMatchObject({
      watching: ['screen:2'],
      focused: undefined,
    });
  });
});

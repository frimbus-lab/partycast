import { describe, expect, it } from 'vitest';

import { cameraAllowed } from './camera-control';
import { shareAllowed } from './shares';
import {
  gainOf,
  MAX_WATCHED,
  NO_WATCH,
  parseVideoKey,
  streamAudio,
  videoKey,
  type WatchView,
  waitingFor,
  withAudible,
  withAudio,
  withAvailable,
  withFocus,
  withFullscreen,
  withGone,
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

  it('keeps a video that went away waiting, focused, until it is gone', () => {
    const watch = withFocus(withWatching(publishing(2, 3), 'screen:2', true), 'screen:3');
    const away = withAvailable(watch, 'screen', new Set([2]));
    expect(away).toMatchObject({ watching: ['screen:2', 'screen:3'], focused: 'screen:3' });
    expect(waitingFor(away)).toEqual(['screen:3']);
    expect(withGone(away, 'screen:3')).toMatchObject({
      watching: ['screen:2'],
      focused: undefined,
    });
    const back = withAvailable(away, 'screen', new Set([2, 3]));
    expect(waitingFor(back)).toEqual([]);
    expect(withGone(back, 'screen:3')).toBe(back);
  });
});

/** Watching each key in turn, from a view where members 2 to 7 share with sound. */
const watching = (...keys: string[]) =>
  keys.reduce(
    (watch, key) => withWatching(watch, key, true),
    withAudible(publishing(2, 3, 4, 5, 6, 7), new Set([2, 3, 4, 5, 6, 7])),
  );

describe('the cap on videos watched', () => {
  it('refuses a fifth, saying so, and takes one again once another stops', () => {
    const four = watching('screen:2', 'screen:3', 'screen:4', 'screen:5');
    expect(four.watching).toHaveLength(MAX_WATCHED);
    expect(four.refused).toBe(false);
    const refused = withWatching(four, 'screen:6', true);
    expect(refused.watching).toEqual(four.watching);
    expect(refused.refused).toBe(true);
    const fewer = withWatching(refused, 'screen:2', false);
    expect(withWatching(fewer, 'screen:6', true)).toMatchObject({
      watching: ['screen:3', 'screen:4', 'screen:5', 'screen:6'],
      refused: false,
    });
  });

  it('refuses focusing a fifth, leaving the focus where it was', () => {
    const four = withFocus(watching('screen:2', 'screen:3', 'screen:4', 'screen:5'), 'screen:3');
    expect(withFocus(four, 'screen:6')).toMatchObject({ focused: 'screen:3', refused: true });
  });

  it('counts cameras with screen shares', () => {
    const both = withAvailable(publishing(2, 3, 4, 5), 'camera', new Set([6]));
    const four = ['screen:2', 'screen:3', 'screen:4', 'screen:5'].reduce(
      (watch, key) => withWatching(watch, key, true),
      both,
    );
    expect(withWatching(four, 'camera:6', true).refused).toBe(true);
  });

  it('counts a video waiting for its member, which holds its place until it goes', () => {
    const four = watching('screen:2', 'screen:3', 'screen:4', 'screen:5');
    const away = withAvailable(four, 'screen', new Set([3, 4, 5, 6]));
    expect(withWatching(away, 'screen:6', true)).toMatchObject({
      watching: four.watching,
      refused: true,
    });
    const back = withAvailable(away, 'screen', new Set([2, 3, 4, 5, 6]));
    expect(back.watching).toEqual(four.watching);
    expect(withWatching(withGone(away, 'screen:2'), 'screen:6', true).watching).toEqual([
      'screen:3',
      'screen:4',
      'screen:5',
      'screen:6',
    ]);
  });
});

describe('a refusal', () => {
  it('no longer holds once a video goes', () => {
    const refused = withWatching(
      watching('screen:2', 'screen:3', 'screen:4', 'screen:5'),
      'screen:6',
      true,
    );
    expect(refused.refused).toBe(true);
    expect(withWatching(refused, 'screen:2', false).refused).toBe(false);
    const away = withAvailable(refused, 'screen', new Set([3, 4, 5, 6]));
    expect(away.refused).toBe(true);
    expect(withGone(away, 'screen:2').refused).toBe(false);
    expect(withFocus(refused, 'screen:2').refused).toBe(true);
  });
});

describe('a video that ends', () => {
  it('goes with its focus and full screen, leaving the others; its sound is kept', () => {
    let watch = withFullscreen(watching('screen:2', 'screen:3'), 'screen:3');
    watch = withAudio(watch, 'screen:3', { muted: true });
    const ended = withGone(withAvailable(watch, 'screen', new Set([2])), 'screen:3');
    expect(ended).toMatchObject({
      watching: ['screen:2'],
      focused: undefined,
      fullscreen: undefined,
    });
    const back = withWatching(withAvailable(ended, 'screen', new Set([2, 3])), 'screen:3', true);
    expect(streamAudio(back, 'screen:3').muted).toBe(true);
  });
});

describe('the sound of each share', () => {
  it('mutes and sets the volume of one share, kept whatever the layout', () => {
    let watch = withAudio(watching('screen:2', 'screen:3'), 'screen:2', { muted: true });
    watch = withAudio(watch, 'screen:3', { volume: 0.4 });
    watch = withFocus(withFocus(watch, 'screen:3'), undefined);
    expect(streamAudio(watch, 'screen:2')).toEqual({ muted: true, volume: 1 });
    expect(streamAudio(watch, 'screen:3')).toEqual({ muted: false, volume: 0.4 });
    expect(gainOf(streamAudio(watch, 'screen:2'))).toBe(0);
    expect(gainOf(streamAudio(watch, 'screen:3'))).toBe(0.4);
  });

  it('keeps the volume between 0 and 1', () => {
    const loud = withAudio(watching('screen:2'), 'screen:2', { volume: 3 });
    expect(streamAudio(loud, 'screen:2').volume).toBe(1);
    expect(streamAudio(withAudio(loud, 'screen:2', { volume: -1 }), 'screen:2').volume).toBe(0);
  });

  it('is muted at a volume of 0, and unmuting from there comes back at full volume', () => {
    const silent = withAudio(watching('screen:2'), 'screen:2', { volume: 0 });
    expect(streamAudio(silent, 'screen:2')).toEqual({ muted: true, volume: 0 });
    const unmuted = withAudio(silent, 'screen:2', { muted: false });
    expect(streamAudio(unmuted, 'screen:2')).toEqual({ muted: false, volume: 1 });
    const quiet = withAudio(silent, 'screen:2', { volume: 0.3 });
    expect(streamAudio(quiet, 'screen:2')).toEqual({ muted: false, volume: 0.3 });
    const again = withAudio(withAudio(quiet, 'screen:2', { muted: true }), 'screen:2', {
      muted: false,
    });
    expect(streamAudio(again, 'screen:2').volume).toBe(0.3);
  });

  it('changes nothing for a share without sound, a camera, or a video not watched', () => {
    const silent: WatchView = withWatching(publishing(2), 'screen:2', true);
    expect(withAudio(silent, 'screen:2', { muted: true })).toBe(silent);
    const notWatched = watching('screen:2');
    expect(withAudio(notWatched, 'screen:3', { muted: true })).toBe(notWatched);
  });

  it('keeps a share’s sound, by member and kind, across stopping and watching again', () => {
    const quiet = withAudio(watching('screen:2'), 'screen:2', { volume: 0.25 });
    const again = withWatching(withWatching(quiet, 'screen:2', false), 'screen:2', true);
    expect(streamAudio(again, 'screen:2')).toEqual({ muted: false, volume: 0.25 });
  });
});

describe('full screen', () => {
  it('follows one watched video, focusing it, so leaving returns to the focus', () => {
    const watch = withFullscreen(watching('screen:2', 'screen:3'), 'screen:3');
    expect(watch).toMatchObject({ fullscreen: 'screen:3', focused: 'screen:3' });
    expect(withFullscreen(watch, undefined)).toMatchObject({
      fullscreen: undefined,
      focused: 'screen:3',
    });
  });

  it('ignores a video not watched', () => {
    const watch = watching('screen:2');
    expect(withFullscreen(watch, 'screen:3')).toBe(watch);
  });

  it('ends when its video stops being watched', () => {
    const watch = withFullscreen(watching('screen:2'), 'screen:2');
    expect(withWatching(watch, 'screen:2', false)).toMatchObject({
      fullscreen: undefined,
      focused: undefined,
    });
  });
});

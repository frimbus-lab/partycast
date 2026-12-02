// A watched video whose member leaves, as when their own connection starts over, waits
// for them to publish it again before it is let go (issue #33).

import { describe, expect, it } from 'vitest';
import type { FakeRoom } from '../test-support/voice-room';
import { inVoice, tick } from '../test-support/voice-session';
import { decodeAudience, encodeAudience } from './audience';
import { streamAudio, WATCH_GRACE_MS, waitingFor } from './videos';

/** Watching Bruno's share (2), focused and at 40%, after Carla's (3). */
async function watchingBruno() {
  const parts = await inVoice();
  const { session, room } = parts;
  room.events.shares(['2', '3']);
  room.events.audible(['2', '3']);
  session.videos.watch('screen:3', true);
  session.videos.watch('screen:2', true);
  session.videos.focus('screen:2');
  session.videos.setAudio('screen:2', { volume: 0.4 });
  const video = document.createElement('video');
  session.videos.show('screen:2', video);
  return { ...parts, video, watch: () => session.getView().watch };
}

/** Bruno's connection starts over: LiveKit reports him gone, and his share with him. */
function brunoLeaves(room: FakeRoom): void {
  room.events.departed('2');
  room.events.shares(['3']);
  room.events.audible(['3']);
}

/** Bruno is back, in a new session under the same identity, and shares again. */
function brunoShares(room: FakeRoom): void {
  room.events.shares(['2', '3']);
  room.events.audible(['2', '3']);
}

describe('a watched share whose sharer leaves', () => {
  it('waits in its place, focused, at its volume, and carries on when shared again', async () => {
    const { room, clock, video, watch } = await watchingBruno();
    brunoLeaves(room);
    expect(watch()).toMatchObject({ watching: ['screen:3', 'screen:2'], focused: 'screen:2' });
    expect(waitingFor(watch())).toEqual(['screen:2']);
    expect(clock.pending()).toEqual([WATCH_GRACE_MS]);
    clock.advance(WATCH_GRACE_MS - 1);
    brunoShares(room);
    expect(waitingFor(watch())).toEqual([]);
    expect(clock.pending()).toEqual([]);
    expect(room.shown.get('screen:2')).toBe(video);
    clock.advance(WATCH_GRACE_MS);
    expect(watch()).toMatchObject({ watching: ['screen:3', 'screen:2'], focused: 'screen:2' });
    expect(streamAudio(watch(), 'screen:2').volume).toBe(0.4);
  });

  it('is let go once its grace runs out, with its focus', async () => {
    const { room, clock, watch } = await watchingBruno();
    brunoLeaves(room);
    clock.advance(WATCH_GRACE_MS);
    expect(watch()).toMatchObject({ watching: ['screen:3'], focused: undefined });
    brunoShares(room);
    expect(watch().watching).toEqual(['screen:3']);
  });

  it('ends at once when stopped while waiting, and does not come back by itself', async () => {
    const { session, room, clock, watch } = await watchingBruno();
    brunoLeaves(room);
    session.videos.watch('screen:2', false);
    expect(watch().watching).toEqual(['screen:3']);
    expect(clock.pending()).toEqual([]);
    brunoShares(room);
    expect(watch().watching).toEqual(['screen:3']);
  });

  it('ends at once when the sharer stops sharing on purpose', async () => {
    const { room, clock, watch } = await watchingBruno();
    room.events.ended('2', 'screen');
    room.events.shares(['3']);
    expect(watch()).toMatchObject({ watching: ['screen:3'], focused: undefined });
    expect(clock.pending()).toEqual([]);
  });

  it('is not picked up by another kind of video from the same member', async () => {
    const { room, clock, watch } = await watchingBruno();
    brunoLeaves(room);
    room.events.cameras(['2']);
    expect(waitingFor(watch())).toEqual(['screen:2']);
    clock.advance(WATCH_GRACE_MS);
    expect(watch().watching).toEqual(['screen:3']);
    expect(watch().available.has('camera:2')).toBe(true);
  });

  it('keeps its place among the four watched until it goes', async () => {
    const { session, room, watch } = await watchingBruno();
    room.events.shares(['2', '3', '4', '5']);
    session.videos.watch('screen:4', true);
    session.videos.watch('screen:5', true);
    room.events.shares(['3', '4', '5', '6']);
    expect(session.videos.watch('screen:6', true)).toBe(false);
    expect(watch()).toMatchObject({ refused: true });
    session.videos.watch('screen:2', false);
    expect(session.videos.watch('screen:6', true)).toBe(true);
  });

  it('waits again from the start after the viewer’s own reconnect', async () => {
    const { room, clock, watch } = await watchingBruno();
    brunoLeaves(room);
    clock.advance(WATCH_GRACE_MS / 2);
    room.events.state('reconnecting');
    room.events.shares([]);
    expect(clock.pending()).toEqual([]);
    clock.advance(WATCH_GRACE_MS * 2);
    expect(watch().watching).toEqual(['screen:3', 'screen:2']);
    room.events.state('connected');
    room.events.shares(['3']);
    await tick();
    expect(clock.pending()).toEqual([WATCH_GRACE_MS]);
    clock.advance(WATCH_GRACE_MS - 1);
    brunoShares(room);
    clock.advance(WATCH_GRACE_MS);
    expect(watch()).toMatchObject({ watching: ['screen:3', 'screen:2'], focused: 'screen:2' });
  });

  it('leaves no grace running once voice ends', async () => {
    const { session, room, clock, join } = await watchingBruno();
    brunoLeaves(room);
    await session.leave();
    expect(clock.pending()).toEqual([]);
    await join();
    await tick();
    clock.advance(WATCH_GRACE_MS);
    expect(session.getView().watch.watching).toEqual([]);
  });

  it('tells the sharer it no longer watches while away, and watches again once back', async () => {
    const { room } = await watchingBruno();
    const toBruno = () =>
      room.sendData.mock.calls
        .filter(([, to]) => to?.includes('2'))
        .map(([payload]) => decodeAudience(payload));
    const before = toBruno().length;
    brunoLeaves(room);
    room.events.data('2', encodeAudience({ type: 'sync-request' }));
    brunoShares(room);
    expect(toBruno().slice(before)).toEqual([
      { type: 'watch-state', watching: [] },
      { type: 'watch-state', watching: ['2'] },
    ]);
  });
});

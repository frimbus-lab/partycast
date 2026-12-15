import { afterEach, describe, expect, it, vi } from 'vitest';

import { FakeRoom } from '../test-support/voice-room';
import { decodeAudience, encodeAudience } from './audience';
import { ANSWER_EVERY_MS } from './audience-control';
import type { RoomEvents } from './room';
import { NO_WATCH, type WatchView } from './videos';
import { WatchControl } from './watch-control';

const DEVICES = { microphone: 'default', speaker: 'default' };

function setup() {
  let room: FakeRoom | undefined = new FakeRoom({} as RoomEvents, DEVICES);
  let watch: WatchView = NO_WATCH;
  let sharing = false;
  const setWatch = vi.fn((next: WatchView) => {
    watch = next;
  });
  const videos = new WatchControl({
    room: () => room,
    watch: () => watch,
    setWatch,
    sharing: () => sharing,
    reconnecting: () => false,
  });
  videos.events.shares(['2', '3']);
  videos.events.cameras(['4']);
  const sent = () =>
    (room?.sendData.mock.calls ?? []).map(([payload, to]) => [decodeAudience(payload), to]);
  return {
    videos,
    sent,
    setWatch,
    watch: () => watch,
    share: (on: boolean) => {
      sharing = on;
      videos.audience.sharing(on);
    },
    replaceRoom: () => {
      room = new FakeRoom({} as RoomEvents, DEVICES);
    },
  };
}

const state = (...watching: string[]) => encodeAudience({ type: 'watch-state', watching });

afterEach(() => {
  vi.useRealTimers();
});

const request = encodeAudience({ type: 'sync-request' });

describe('telling sharers what the member watches', () => {
  it('tells each sharer only whether its own share is watched, when that changes', () => {
    const { videos, sent } = setup();
    videos.watch('screen:2', true);
    videos.watch('camera:4', true);
    videos.watch('screen:3', true);
    videos.watch('screen:2', false);
    expect(sent()).toEqual([
      [{ type: 'watch-state', watching: ['2'] }, ['2']],
      [{ type: 'watch-state', watching: ['3'] }, ['3']],
      [{ type: 'watch-state', watching: [] }, ['2']],
    ]);
  });

  it('answers a member sharing a screen, and says it again once connected again', () => {
    const { videos, sent } = setup();
    videos.watch('screen:2', true);
    videos.watch('screen:3', true);
    videos.events.data('2', request);
    videos.audience.resync();
    expect(sent().slice(2)).toEqual([
      [{ type: 'watch-state', watching: ['2'] }, ['2']],
      [{ type: 'watch-state', watching: ['2'] }, ['2']],
      [{ type: 'watch-state', watching: ['3'] }, ['3']],
    ]);
  });

  it('answers nobody who is not sharing, and each sharer once a second at most', () => {
    vi.useFakeTimers();
    const { videos, sent } = setup();
    videos.events.data('9', request);
    expect(sent()).toEqual([]);
    videos.events.data('3', request);
    videos.events.data('3', request);
    videos.events.data('2', request);
    expect(sent()).toEqual([
      [{ type: 'watch-state', watching: [] }, ['3']],
      [{ type: 'watch-state', watching: [] }, ['2']],
    ]);
    vi.advanceTimersByTime(ANSWER_EVERY_MS);
    videos.events.data('3', request);
    expect(sent()).toHaveLength(3);
  });
});

describe('who watches the member’s share', () => {
  it('asks everyone when the share starts, and counts who says they watch it', () => {
    const { videos, sent, share, watch } = setup();
    share(true);
    expect(sent()).toEqual([[{ type: 'sync-request' }, undefined]]);
    videos.events.data('3', state('1', '2'));
    videos.events.data('5', state('1'));
    videos.events.data('4', state('2'));
    expect(watch().audience).toEqual([3, 5]);
    videos.events.data('5', state());
    videos.events.departed('3');
    expect(watch().audience).toEqual([]);
    videos.events.data('6', new TextEncoder().encode('not json'));
    expect(watch().audience).toEqual([]);
  });

  it('asks each participant who joins while it shares, and nobody while it does not', () => {
    const { videos, sent, share, watch } = setup();
    videos.events.arrived('3');
    expect(sent()).toEqual([]);
    share(true);
    videos.events.arrived('5');
    expect(sent().slice(1)).toEqual([[{ type: 'sync-request' }, ['5']]]);
    videos.events.data('5', state('1'));
    expect(watch().audience).toEqual([5]);
    share(false);
    videos.events.arrived('6');
    expect(sent()).toHaveLength(2);
  });

  it('leaves the view alone when who watches has not changed', () => {
    const { videos, share, setWatch } = setup();
    share(true);
    videos.events.data('3', state('1'));
    const shown = setWatch.mock.calls.length;
    videos.events.data('3', state('1'));
    videos.events.data('5', state());
    expect(setWatch).toHaveBeenCalledTimes(shown);
  });

  it('knows its audience again after its own reconnect, from those who still watch', () => {
    const { videos, share, watch } = setup();
    share(true);
    videos.events.data('3', state('1'));
    videos.events.data('5', state('1'));
    expect(watch().audience).toEqual([3, 5]);
    videos.events.departed('3');
    videos.events.departed('5');
    share(false);
    share(true);
    expect(watch().audience).toEqual([]);
    videos.events.data('3', state('1'));
    expect(watch().audience).toEqual([3]);
  });

  it('keeps nobody once the share ends, asks again after a reconnect, and starts afresh', () => {
    const { videos, sent, share, watch, replaceRoom } = setup();
    share(true);
    videos.events.data('3', state('1'));
    videos.audience.resync();
    expect(sent().at(-1)).toEqual([{ type: 'sync-request' }, undefined]);
    share(false);
    expect(watch().audience).toEqual([]);
    share(true);
    videos.events.data('3', state('1'));
    replaceRoom();
    videos.events.data('5', state('1'));
    expect(watch().audience).toEqual([5]);
  });
});

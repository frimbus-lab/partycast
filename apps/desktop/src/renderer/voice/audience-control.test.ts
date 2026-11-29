import { describe, expect, it } from 'vitest';

import { FakeRoom } from '../test-support/voice-room';
import { decodeAudience, encodeAudience } from './audience';
import type { RoomEvents } from './room';
import { NO_WATCH, type WatchView } from './videos';
import { WatchControl } from './watch-control';

const DEVICES = { microphone: 'default', speaker: 'default' };

function setup() {
  let room: FakeRoom | undefined = new FakeRoom({} as RoomEvents, DEVICES);
  let watch: WatchView = NO_WATCH;
  let sharing = false;
  const videos = new WatchControl({
    room: () => room,
    watch: () => watch,
    setWatch: (next) => {
      watch = next;
    },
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

describe('telling sharers what the member watches', () => {
  it('sends the whole set of shares watched to those watched before and now', () => {
    const { videos, sent } = setup();
    videos.watch('screen:2', true);
    videos.watch('camera:4', true);
    videos.watch('screen:3', true);
    videos.watch('screen:2', false);
    expect(sent()).toEqual([
      [{ type: 'watch-state', watching: ['2'] }, ['2']],
      [{ type: 'watch-state', watching: ['2', '3'] }, ['2', '3']],
      [{ type: 'watch-state', watching: ['3'] }, ['2', '3']],
    ]);
  });

  it('answers a sharer who asks, and says it again once connected again', () => {
    const { videos, sent } = setup();
    videos.watch('screen:2', true);
    videos.events.data('2', encodeAudience({ type: 'sync-request' }));
    videos.audience.resync();
    expect(sent().slice(1)).toEqual([
      [{ type: 'watch-state', watching: ['2'] }, ['2']],
      [{ type: 'watch-state', watching: ['2'] }, ['2']],
    ]);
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

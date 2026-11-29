import { describe, expect, it } from 'vitest';

import { FakeRoom } from '../test-support/voice-room';
import type { RoomEvents } from './room';
import { NO_WATCH, type WatchView } from './videos';
import { WatchControl } from './watch-control';

const noEvents = {} as RoomEvents;

function control() {
  let room: FakeRoom | undefined = new FakeRoom(noEvents, {
    microphone: 'default',
    speaker: 'default',
  });
  let watch: WatchView = NO_WATCH;
  const videos = new WatchControl({
    room: () => room,
    watch: () => watch,
    setWatch: (next) => {
      watch = next;
    },
  });
  videos.events.shares(['2', '3']);
  videos.events.audible(['2']);
  return {
    videos,
    room: () => room as FakeRoom,
    replaceRoom: (next: FakeRoom | undefined) => {
      room = next;
    },
    watch: () => watch,
  };
}

describe('the watch control', () => {
  it('plays a share at its gain, muted or not, and keeps it while not watched', () => {
    const { videos, room } = control();
    expect(videos.watch('screen:2', true)).toBe(true);
    videos.setAudio('screen:2', { muted: true });
    expect(room().setStreamVolume).toHaveBeenLastCalledWith('2', 0);
    videos.setAudio('screen:2', { volume: 0.5 });
    expect(room().setStreamVolume).toHaveBeenLastCalledWith('2', 0.5);
    videos.setAudio('screen:2', { muted: true });
    videos.watch('screen:2', false);
    videos.watch('screen:2', true);
    expect(room().setStreamVolume).toHaveBeenLastCalledWith('2', 0);
    expect(room().setStreamVolume).toHaveBeenCalledTimes(3);
  });

  it('says whether a video is watched, refusing a fifth', () => {
    const { videos, watch } = control();
    videos.events.shares(['2', '3', '4', '5', '6']);
    for (const id of [2, 3, 4, 5]) {
      expect(videos.watch(`screen:${id}`, true)).toBe(true);
    }
    expect(videos.watch('screen:6', true)).toBe(false);
    expect(watch().refused).toBe(true);
    videos.dismissRefusal();
    expect(watch().refused).toBe(false);
    videos.stopWatching();
    expect(watch().watching).toEqual([]);
  });

  it('measures the videos the room reports, starting afresh with another room', async () => {
    const { videos, room, replaceRoom } = control();
    const report = (bytes: number, timestamp: number) => [
      { type: 'inbound-rtp', kind: 'video', bytesReceived: bytes, timestamp },
    ];
    room().videoReports = new Map([['screen:2', report(0, 0)]]);
    await videos.measure();
    room().videoReports = new Map([['screen:2', report(1_000_000, 1000)]]);
    expect((await videos.measure()).videos.get('screen:2')?.bitrate).toBe(8_000_000);
    const next = new FakeRoom(noEvents, { microphone: 'default', speaker: 'default' });
    next.videoReports = new Map([['screen:2', report(2_000_000, 2000)]]);
    replaceRoom(next);
    expect((await videos.measure()).videos.get('screen:2')?.level).toBe('measuring');
    replaceRoom(undefined);
    expect((await videos.measure()).videos.size).toBe(0);
  });

  it('keeps the preview of the member’s own share hidden or shown', () => {
    const { videos, watch } = control();
    videos.setPreviewHidden(true);
    expect(watch().previewHidden).toBe(true);
  });
});

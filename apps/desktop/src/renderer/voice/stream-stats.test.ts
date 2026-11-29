import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { StreamMeter, strained } from './stream-stats';

interface Sample {
  readonly at: number;
  readonly bytes: number;
  readonly lost?: number;
  readonly received?: number;
}

const report = ({ at, bytes, lost = 0, received = 1000 }: Sample, extra: object[] = []) => [
  {
    type: 'inbound-rtp',
    kind: 'video',
    timestamp: at,
    bytesReceived: bytes,
    packetsLost: lost,
    packetsReceived: received,
    frameWidth: 1920,
    frameHeight: 1080,
    framesPerSecond: 59.6,
  },
  { type: 'inbound-rtp', kind: 'audio', bytesReceived: 99, timestamp: at },
  ...extra,
];

describe('the stream meter', () => {
  it('waits for two measurements, then gives the bitrate, size, frame rate and loss', () => {
    const meter = new StreamMeter();
    const first = meter.measure(new Map([['screen:2', report({ at: 0, bytes: 0 })]]));
    expect(first.videos.get('screen:2')).toEqual({
      level: 'measuring',
      width: 1920,
      height: 1080,
      frameRate: 59.6,
    });
    const second = meter.measure(
      new Map([['screen:2', report({ at: 2000, bytes: 2_000_000, lost: 5, received: 1495 })]]),
    );
    expect(second.videos.get('screen:2')).toMatchObject({
      level: 'good',
      bitrate: 8_000_000,
      loss: 0.01,
    });
    expect(second.downlink).toEqual({ bitrate: 8_000_000, loss: 0.01 });
  });

  it('rates a video by its loss: fair past 1%, poor past 5%', () => {
    const rate = (lost: number) => {
      const meter = new StreamMeter();
      meter.measure(new Map([['camera:3', report({ at: 0, bytes: 0, received: 0 })]]));
      const next = report({ at: 1000, bytes: 1000, lost, received: 100 - lost });
      return meter.measure(new Map([['camera:3', next]])).videos.get('camera:3')?.level;
    };
    expect(rate(0)).toBe('good');
    expect(rate(2)).toBe('fair');
    expect(rate(6)).toBe('poor');
  });

  it('adds the videos up, with the browser’s estimate of the downlink', () => {
    const meter = new StreamMeter();
    const pair = {
      type: 'candidate-pair',
      nominated: true,
      state: 'succeeded',
      availableIncomingBitrate: 20_000_000,
    };
    const both = (at: number, bytes: number) =>
      new Map([
        ['screen:2', report({ at, bytes }, [pair])],
        ['screen:3', report({ at, bytes })],
      ]);
    meter.measure(both(0, 0));
    const { downlink } = meter.measure(both(1000, 1_500_000));
    expect(downlink).toMatchObject({ bitrate: 24_000_000, available: 20_000_000 });
    expect(strained(downlink, 2)).toBe(true);
  });

  it('forgets a video no longer reported, and one without a video entry is measuring', () => {
    const meter = new StreamMeter();
    meter.measure(new Map([['screen:2', report({ at: 0, bytes: 0 })]]));
    meter.measure(new Map([['screen:3', []]]));
    const again = meter.measure(new Map([['screen:2', report({ at: 1000, bytes: 100 })]]));
    expect(again.videos.get('screen:2')?.level).toBe('measuring');
  });
});

describe('a strained downlink', () => {
  it('needs two videos or more', () => {
    expect(strained({ bitrate: 30e6, available: 1e6, loss: 0.5 }, 1)).toBe(false);
  });

  it('is past 85% of the estimate, or losing more than 2%', () => {
    expect(strained({ bitrate: 17e6, available: 20e6 }, 2)).toBe(false);
    expect(strained({ bitrate: 17.1e6, available: 20e6 }, 2)).toBe(true);
    expect(strained({ bitrate: 17e6, loss: 0.02 }, 3)).toBe(false);
    expect(strained({ bitrate: 17e6, loss: 0.03 }, 3)).toBe(true);
  });

  test.prop([fc.nat(), fc.nat({ max: 1 })])('never with one video', (bitrate, loss) => {
    expect(strained({ bitrate, available: 1, loss }, 1)).toBe(false);
  });
});

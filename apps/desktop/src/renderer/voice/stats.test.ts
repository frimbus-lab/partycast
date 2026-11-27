import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { VoiceMeter } from './stats';

const summarizeStats = (sent: Iterable<unknown>, received: readonly Iterable<unknown>[]) =>
  new VoiceMeter().measure(sent, received);

describe('VoiceMeter', () => {
  it('reads the round trip, loss sending, and the worst jitter and total loss receiving', () => {
    const sent = [
      { type: 'candidate-pair', nominated: false, state: 'succeeded', currentRoundTripTime: 9 },
      { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.042 },
      { type: 'remote-inbound-rtp', kind: 'audio', fractionLost: 0.02 },
      'not an entry',
    ];
    const received = [
      [{ type: 'inbound-rtp', kind: 'audio', packetsLost: 5, packetsReceived: 95, jitter: 0.01 }],
      [
        { type: 'inbound-rtp', kind: 'audio', packetsLost: 0, packetsReceived: 100, jitter: 0.03 },
        { type: 'codec' },
      ],
    ];
    expect(summarizeStats(sent, received)).toEqual({
      roundTrip: 42,
      jitter: 30,
      sentLoss: 0.02,
      receivedLoss: 5 / 200,
    });
  });

  it('leaves out what it cannot measure', () => {
    expect(summarizeStats([], [])).toEqual({});
    expect(
      summarizeStats([{ type: 'candidate-pair', nominated: true, state: 'in-progress' }], [[]]),
    ).toEqual({});
  });

  it('takes the round trip from what is received while nothing is sent', () => {
    const pair = { type: 'candidate-pair', nominated: true, state: 'succeeded' };
    expect(summarizeStats([], [[{ ...pair, currentRoundTripTime: 0.03 }]])).toEqual({
      roundTrip: 30,
    });
  });

  it('reads received loss over the packets since the last measurement', () => {
    const meter = new VoiceMeter();
    const stream = (id: string, packetsLost: number, packetsReceived: number) => ({
      type: 'inbound-rtp',
      id,
      packetsLost,
      packetsReceived,
    });
    meter.measure([], [[stream('a', 50, 950)]]);
    expect(meter.measure([], [[stream('a', 60, 1040)], [stream('b', 0, 10)]])).toEqual({
      receivedLoss: 10 / 110,
    });
    expect(meter.measure([], [[stream('b', 0, 10)]])).toEqual({});
  });

  test.prop([fc.nat(10_000), fc.nat(10_000)])(
    'reads received loss as a share',
    (lost, received) => {
      const stats = summarizeStats(
        [],
        [[{ type: 'inbound-rtp', packetsLost: lost, packetsReceived: received }]],
      );
      if (lost + received === 0) {
        expect(stats.receivedLoss).toBeUndefined();
      } else {
        expect(stats.receivedLoss).toBeCloseTo(lost / (lost + received));
      }
    },
  );
});

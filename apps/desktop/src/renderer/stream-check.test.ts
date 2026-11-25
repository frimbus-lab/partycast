import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { findOutbound, pinBitrate, toStats } from './stream-check';

type Outbound = Parameters<typeof toStats>[0];

const report = (entries: Record<string, object>) =>
  new Map(Object.entries(entries)) as unknown as RTCStatsReport;

const SDP = [
  'v=0',
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97',
  'a=rtpmap:96 H264/90000',
  'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1',
  'a=rtpmap:97 rtx/90000',
  'a=fmtp:97 apt=96',
  '',
].join('\r\n');

describe('pinBitrate', () => {
  it('starts bandwidth estimation at the preset on every format line', () => {
    const lines = pinBitrate(SDP, 12_000_000).split('\r\n');
    expect(lines.filter((line) => line.startsWith('a=fmtp:'))).toEqual([
      'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;x-google-start-bitrate=12000;x-google-min-bitrate=12000',
      'a=fmtp:97 apt=96;x-google-start-bitrate=12000;x-google-min-bitrate=12000',
    ]);
  });

  test.prop([fc.integer({ min: 1, max: 100_000_000 })])(
    'changes nothing but the format lines, in whole kilobits',
    (bitsPerSecond) => {
      const pinned = pinBitrate(SDP, bitsPerSecond).split('\r\n');
      const original = SDP.split('\r\n');
      const kbps = Math.round(bitsPerSecond / 1000);
      expect(pinned).toHaveLength(original.length);
      pinned.forEach((line, index) => {
        const before = original[index] ?? '';
        const suffix = before.startsWith('a=fmtp:')
          ? `;x-google-start-bitrate=${kbps};x-google-min-bitrate=${kbps}`
          : '';
        expect(line).toBe(`${before}${suffix}`);
      });
    },
  );
});

describe('stream statistics', () => {
  const outbound: Outbound = {
    id: 'out',
    type: 'outbound-rtp',
    kind: 'video',
    timestamp: 2000,
    codecId: 'codec',
    encoderImplementation: 'OpenH264',
    powerEfficientEncoder: false,
    frameWidth: 1920,
    frameHeight: 1080,
    framesPerSecond: 60,
    framesEncoded: 120,
    totalEncodeTime: 0.6,
    qualityLimitationReason: 'cpu',
  } as Outbound;

  it('finds the outbound video stream', () => {
    const stats = report({
      audio: { type: 'outbound-rtp', kind: 'audio' },
      inbound: { type: 'inbound-rtp', kind: 'video' },
      out: outbound,
    });
    expect(findOutbound(stats)).toBe(outbound);
    expect(
      findOutbound(report({ audio: { type: 'outbound-rtp', kind: 'audio' } })),
    ).toBeUndefined();
  });

  it('reports what the encoder achieves', () => {
    const stats = toStats(outbound, report({ codec: { mimeType: 'video/H264' } }), 11_999.6);
    expect(stats).toEqual({
      encoder: 'OpenH264',
      hardware: false,
      codec: 'H264',
      width: 1920,
      height: 1080,
      fps: 60,
      kbps: 12_000,
      encodeMs: 5,
      limitation: 'cpu',
    });
  });

  it('reports unknown values before the encoder has produced any', () => {
    const empty = { id: 'out', type: 'outbound-rtp', kind: 'video', timestamp: 0 } as Outbound;
    expect(toStats(empty, report({}), 0)).toEqual({
      encoder: 'unknown',
      hardware: undefined,
      codec: 'unknown',
      width: 0,
      height: 0,
      fps: 0,
      kbps: 0,
      encodeMs: 0,
      limitation: 'unknown',
    });
  });
});

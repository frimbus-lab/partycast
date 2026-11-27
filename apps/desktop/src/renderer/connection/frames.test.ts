import { test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { serverEvent } from '../test-support/frames';
import { decodeFrame, encodeFrame } from './frames';

describe('decodeFrame', () => {
  test.prop([serverEvent])('decodes every event the server sends', (event) => {
    expect(decodeFrame(encodeFrame(event as never))).toEqual(event);
  });

  it('ignores what it does not know, and broken frames', () => {
    for (const text of [
      '',
      'not json',
      '42',
      'null',
      '{"seq":1}',
      '{"type":"voiceStarted","seq":3}',
      '{"type":"toString","seq":1}',
      '{"type":"presence"}',
      '{"type":"presence","seq":"1"}',
      '{"type":"pong"}',
      '{"type":"pong","nonce":"1"}',
    ]) {
      expect(decodeFrame(text)).toBeUndefined();
    }
  });

  it('accepts ready without seq and keeps fields from a newer server', () => {
    const ready = {
      type: 'ready',
      member: {},
      online: [],
      cursor: { epoch: 'e', seq: 0 },
      resumed: false,
      extra: 1,
    };
    expect(decodeFrame(JSON.stringify(ready))).toEqual(ready);
  });

  it('accepts pong without seq', () => {
    expect(decodeFrame('{"type":"pong","nonce":7}')).toEqual({ type: 'pong', nonce: 7 });
  });
});

import { readFileSync } from 'node:fs';

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { decode, FrameError, FrameReader, HEADER_LEN, MAX_PAYLOAD } from './frames';

interface Vector {
  readonly name: string;
  readonly hex: string;
  readonly frame?: Record<string, unknown>;
  readonly error?: string;
}

const vectors = JSON.parse(
  readFileSync(
    `${import.meta.dirname}/../../../../../docs/spec/test-vectors/capture-v1.json`,
    'utf8',
  ),
) as { valid: Vector[]; invalid: Vector[] };

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));

/** A frame the helper could write, built as crates/capture-sidecar/src/frame.rs does. */
function frame(kind: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER_LEN + payload.length);
  const view = new DataView(out.buffer);
  out.set([0x50, 0x43, 1, kind]);
  view.setUint32(4, payload.length, true);
  out.set(payload, HEADER_LEN);
  return out;
}

function audioFrame(position: number, flags: number, pcm: Uint8Array): Uint8Array {
  const payload = new Uint8Array(12 + pcm.length);
  const view = new DataView(payload.buffer);
  view.setBigUint64(0, BigInt(position), true);
  view.setUint32(8, flags, true);
  payload.set(pcm, 12);
  return frame(2, payload);
}

const pcm = fc
  .integer({ min: 0, max: 64 })
  .chain((blocks) => fc.uint8Array({ minLength: blocks * 4, maxLength: blocks * 4 }));

describe('the shared vectors', () => {
  it.each(vectors.valid)('reads $name', ({ hex, frame: meaning }) => {
    const decoded = decode(bytes(hex));
    expect(decoded?.length).toBe(hex.length / 2);
    const { frame: read } = decoded ?? {};
    const expected = { ...meaning };
    if ('pcmHex' in expected) {
      expect(read).toMatchObject({ pcm: bytes(String(expected.pcmHex)) });
      delete expected.pcmHex;
    }
    // The app reads the helper's own `badArguments` as a crash: its mistake, not the person's.
    if (expected.failure === 'badArguments') {
      expected.failure = 'crashed';
    }
    expect(read).toMatchObject(expected);
  });

  it.each(vectors.invalid)('refuses $name', ({ hex, error }) => {
    expect(() => decode(bytes(hex))).toThrow(expect.objectContaining({ code: error }));
  });
});

describe('FrameReader', () => {
  test.prop([
    fc.array(fc.tuple(fc.nat(2 ** 40), fc.nat(3), pcm), { minLength: 1, maxLength: 8 }),
    fc.nat(40),
  ])('reads frames however the stream is cut', (audio, step) => {
    const stream = Buffer.concat(
      audio.map(([position, flags, samples]) => audioFrame(position, flags, samples)),
    );
    const reader = new FrameReader();
    const read = [];
    for (let at = 0; at < stream.length; at += step + 1) {
      read.push(...reader.push(stream.subarray(at, at + step + 1)));
      expect(reader.held).toBeLessThanOrEqual(HEADER_LEN + MAX_PAYLOAD);
    }
    expect(reader.held).toBe(0);
    expect(read).toEqual(
      audio.map(([position, flags, samples]) => ({ kind: 'audio', position, flags, pcm: samples })),
    );
  });

  test.prop([fc.integer({ min: MAX_PAYLOAD + 1, max: 2 ** 32 - 1 })])(
    'refuses an oversized frame from its header alone',
    (length) => {
      const header = frame(2, new Uint8Array(0));
      new DataView(header.buffer).setUint32(4, length, true);
      expect(() => new FrameReader().push(header)).toThrow(FrameError);
    },
  );

  test.prop([fc.uint8Array({ maxLength: 64 })])(
    'never throws anything but a FrameError',
    (junk) => {
      try {
        new FrameReader().push(junk);
      } catch (error) {
        expect(error).toBeInstanceOf(FrameError);
      }
    },
  );

  it('refuses positions past what a number holds exactly', () => {
    const late = audioFrame(0, 0, new Uint8Array(4));
    new DataView(late.buffer).setBigUint64(HEADER_LEN, 2n ** 60n, true);
    expect(() => decode(late)).toThrow(expect.objectContaining({ code: 'badPayload' }));
  });

  it('keeps the samples once the chunk they came in is reused', () => {
    const chunk = Buffer.from(audioFrame(0, 0, Uint8Array.of(1, 2, 3, 4)));
    const [read] = new FrameReader().push(chunk);
    chunk.fill(0);
    expect(read).toMatchObject({ pcm: Uint8Array.of(1, 2, 3, 4) });
  });
});

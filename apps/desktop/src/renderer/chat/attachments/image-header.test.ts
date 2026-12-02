import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { isPreviewable, MAX_SIDE, readImageHeader } from './image-header';

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(
    parts.flatMap((part) =>
      typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : part,
    ),
  );

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function png(width: number, height: number) {
  return bytes('\x89PNG\r\n\x1a\n', [0, 0, 0, 13], 'IHDR', be32(width), be32(height), [8, 6]);
}

function jpeg(width: number, height: number) {
  const exif = [0xff, 0xe1, 0x00, 0x08, 1, 2, 3, 4, 5, 6];
  const frame = [0xff, 0xc0, 0x00, 0x11, 8, height >> 8, height & 255, width >> 8, width & 255];
  return bytes([0xff, 0xd8], exif, frame);
}

describe('image headers (ADR 0025)', () => {
  it('reads the four image types', () => {
    expect(readImageHeader(png(40, 30))).toEqual({ type: 'image/png', width: 40, height: 30 });
    expect(readImageHeader(jpeg(640, 480))).toEqual({
      type: 'image/jpeg',
      width: 640,
      height: 480,
    });
    expect(readImageHeader(bytes('GIF89a', [0x40, 1, 0xf0, 0]))).toEqual({
      type: 'image/gif',
      width: 320,
      height: 240,
    });
    const vp8x = bytes(
      'RIFF',
      [0, 0, 0, 0],
      'WEBPVP8X',
      [10, 0, 0, 0, 0, 0, 0, 0],
      [0x3f, 1, 0, 0xef, 0, 0],
    );
    expect(readImageHeader(vp8x)).toEqual({ type: 'image/webp', width: 320, height: 240 });
    const vp8l = bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8L', [0, 0, 0, 0, 0x2f], [0x09, 0xc0, 0x01, 0]);
    expect(readImageHeader(vp8l)).toEqual({ type: 'image/webp', width: 10, height: 8 });
  });

  it('reads lossy WebP, and refuses a WebP chunk it does not know', () => {
    const lossy = bytes(
      'RIFF',
      [0, 0, 0, 0],
      'WEBPVP8 ',
      [0, 0, 0, 0, 0, 0, 0],
      [0x9d, 0x01, 0x2a],
      [0x40, 0x01, 0xf0, 0x00],
    );
    expect(readImageHeader(lossy)).toEqual({ type: 'image/webp', width: 320, height: 240 });
    expect(readImageHeader(bytes('RIFF', [0, 0, 0, 0], 'WEBPALPH', [0, 0, 0, 0]))).toBeUndefined();
    const notLossless = bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8L', [0, 0, 0, 0, 0x00], [0, 0, 0, 0]);
    expect(readImageHeader(notLossless)).toBeUndefined();
  });

  it('walks JPEG segments and stops at a broken one', () => {
    const lostMarker = bytes(
      [0xff, 0xd8],
      [0xff, 0xe1, 0, 4, 1, 2],
      [0x00, 0xc0, 0, 17, 8, 0, 1, 0, 1],
    );
    expect(readImageHeader(lostMarker)).toBeUndefined();
    const huffmanThenFrame = bytes(
      [0xff, 0xd8],
      [0xff, 0xc4, 0x00, 0x02],
      [0xff, 0xc2, 0x00, 0x11, 8, 0, 10, 0, 20],
    );
    expect(readImageHeader(huffmanThenFrame)).toEqual({
      type: 'image/jpeg',
      width: 20,
      height: 10,
    });
    const empty = bytes([0xff, 0xd8], [0xff, 0xe0, 0x00, 0x00, 0, 0, 0, 0, 0, 0]);
    expect(readImageHeader(empty)).toBeUndefined();
  });

  it('refuses markup, truncated headers and other files', () => {
    expect(readImageHeader(bytes('<svg onload="alert(1)"/>'))).toBeUndefined();
    expect(readImageHeader(bytes('\x89PNG\r\n\x1a\n'))).toBeUndefined();
    expect(readImageHeader(bytes('%PDF-1.7'))).toBeUndefined();
    expect(readImageHeader(bytes([0xff, 0xd8, 0xff, 0xe1, 0, 1, 0, 0, 0, 0]))).toBeUndefined();
  });

  it('decodes only images bounded in bytes, sides and pixels', () => {
    const header = (width: number, height: number) => ({
      type: 'image/png' as const,
      width,
      height,
    });
    expect(isPreviewable(header(4000, 3000), 1000)).toBe(true);
    expect(isPreviewable(header(MAX_SIDE + 1, 10), 1000)).toBe(false);
    expect(isPreviewable(header(8000, 8000), 1000)).toBe(false);
    expect(isPreviewable(header(0, 10), 1000)).toBe(false);
    expect(isPreviewable(header(10, 10), 21 * 1024 * 1024)).toBe(false);
    expect(isPreviewable(undefined, 10)).toBe(false);
  });

  test.prop([fc.integer({ min: 1, max: 65_535 }), fc.integer({ min: 1, max: 65_535 })])(
    'the size read is the size written',
    (width, height) => {
      expect(readImageHeader(png(width, height))).toMatchObject({ width, height });
      expect(readImageHeader(jpeg(width, height))).toMatchObject({ width, height });
    },
  );

  test.prop([fc.uint8Array({ maxLength: 64 })])('arbitrary bytes never throw', (data) => {
    const header = readImageHeader(data);
    if (header) {
      expect(['image/png', 'image/jpeg', 'image/gif', 'image/webp']).toContain(header.type);
    }
  });
});

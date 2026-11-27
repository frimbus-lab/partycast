import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { jpegHeader, pngHeader, webpHeader } from '../test-support/pictures';
import { pictureFormat, pictureHeader } from './image-header';

describe('pictureHeader', () => {
  it('reads the dimensions of PNG, JPEG and every kind of WebP from the header', () => {
    expect(pictureHeader(pngHeader(800, 600))).toEqual({ format: 'png', width: 800, height: 600 });
    expect(pictureHeader(jpegHeader(1024, 768))).toEqual({
      format: 'jpeg',
      width: 1024,
      height: 768,
    });
    for (const kind of ['VP8 ', 'VP8L', 'VP8X'] as const) {
      expect(pictureHeader(webpHeader(kind, 640, 480))).toEqual({
        format: 'webp',
        width: 640,
        height: 480,
      });
    }
    expect(pictureHeader(webpHeader('VP8X', 70_000, 3))?.width).toBe(70_000);
  });

  it.each([
    ['GIF', new TextEncoder().encode('GIF89a\x01\x00\x01\x00')],
    ['SVG', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['nothing', new Uint8Array()],
  ])('knows no format in %s', (_, bytes) => {
    expect(pictureFormat(bytes)).toBeUndefined();
    expect(pictureHeader(bytes)).toBeUndefined();
  });

  it('has no dimensions for a truncated or empty header', () => {
    expect(pictureHeader(pngHeader(800, 600).subarray(0, 20))).toBeUndefined();
    expect(pictureHeader(pngHeader(0, 600))).toBeUndefined();
    expect(pictureHeader(jpegHeader(10, 10).subarray(0, 12))).toBeUndefined();
  });

  it('skips JPEG fill bytes and markers without a length', () => {
    const jpeg = jpegHeader(320, 240);
    // SOI, then fill bytes and a restart marker before the APP0 segment.
    const padded = new Uint8Array([
      ...jpeg.subarray(0, 2),
      0xff,
      0xff,
      0xff,
      0xd0,
      ...jpeg.subarray(2),
    ]);
    expect(pictureHeader(padded)).toEqual({ format: 'jpeg', width: 320, height: 240 });
  });

  it('has no dimensions for a JPEG whose segments break off, or a WebP of another chunk', () => {
    const broken = jpegHeader(10, 10);
    broken[2] = 0x00;
    expect(pictureHeader(broken)).toBeUndefined();
    const exif = webpHeader('VP8 ', 10, 10);
    exif.set(new TextEncoder().encode('EXIF'), 12);
    expect(pictureHeader(exif)).toBeUndefined();
  });

  test.prop([fc.uint8Array({ maxLength: 64 })])('never throws, whatever the bytes', (bytes) => {
    for (const prefix of [
      [0x89, 0x50, 0x4e, 0x47],
      [0xff, 0xd8, 0xff],
      [...new TextEncoder().encode('RIFF\0\0\0\0WEBP')],
    ]) {
      expect(() => pictureHeader(new Uint8Array([...prefix, ...bytes]))).not.toThrow();
    }
  });
});

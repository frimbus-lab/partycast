import { describe, expect, it } from 'vitest';

import { asTemplate, withLiveDot } from './icon';

const pixel = (bitmap: Uint8Array, size: number, x: number, y: number) =>
  Array.from(bitmap.subarray((y * size + x) * 4, (y * size + x) * 4 + 4));

describe('the live tray icon', () => {
  const size = 32;
  const icon = new Uint8Array(size * size * 4).fill(0x80);

  it('paints a red dot in the bottom-right corner, ringed with transparency', () => {
    const live = withLiveDot(icon, size);
    expect(pixel(live, size, 25, 25)).toEqual([0x45, 0x42, 0xed, 0xff]);
    expect(pixel(live, size, 31, 31)).toEqual([0x80, 0x80, 0x80, 0x80]);
    expect(pixel(live, size, 14, 22)).toEqual([0, 0, 0, 0]);
    expect(pixel(live, size, 4, 4)).toEqual([0x80, 0x80, 0x80, 0x80]);
  });

  it('leaves the original alone', () => {
    withLiveDot(icon, size);
    expect(icon.every((byte) => byte === 0x80)).toBe(true);
  });

  it('refuses a bitmap of another size', () => {
    expect(() => withLiveDot(new Uint8Array(10), size)).toThrow(RangeError);
  });
});

describe('the macOS menu bar icon', () => {
  it('keeps only the coverage, in black', () => {
    const bitmap = Uint8Array.from([10, 20, 30, 255, 40, 50, 60, 0, 1, 2, 3, 128]);
    expect(Array.from(asTemplate(bitmap))).toEqual([0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 128]);
  });
});

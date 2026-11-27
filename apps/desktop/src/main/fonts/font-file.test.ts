import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { nameTable, sfntFont, woff2Font } from '../test-support/fonts';
import { checkFont, familyName, formatOf, MAX_FONT_BYTES } from './font-file';

describe('checkFont', () => {
  it('reads the family of TrueType, OpenType and WOFF2 files', () => {
    expect(checkFont(sfntFont(nameTable('Inter')))).toEqual({
      ok: true,
      format: 'ttf',
      family: 'Inter',
    });
    expect(checkFont(sfntFont(nameTable('Inter'), 'otf'))).toEqual({
      ok: true,
      format: 'otf',
      family: 'Inter',
    });
    expect(checkFont(woff2Font(nameTable('Atkinson')))).toEqual({
      ok: true,
      format: 'woff2',
      family: 'Atkinson',
    });
  });

  it('prefers the typographic family to the style-linked one', () => {
    expect(familyName(nameTable('Inter Light', 'Inter'))).toBe('Inter');
  });

  it.each([
    ['plain text', new TextEncoder().encode('hello, world')],
    ['a PNG', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ['WOFF 1', new TextEncoder().encode('wOFF\0\0\0\0')],
    ['nothing', new Uint8Array()],
  ])('refuses %s by its magic bytes', (_, bytes) => {
    expect(checkFont(bytes)).toEqual({ ok: false, problem: 'notFont' });
  });

  it('refuses a file over the size limit before reading it', () => {
    const big = new Uint8Array(MAX_FONT_BYTES + 1);
    big.set(sfntFont(nameTable('Big')));
    expect(checkFont(big)).toEqual({ ok: false, problem: 'tooLarge' });
  });

  it('refuses a font without a family name, or with tables outside the file', () => {
    expect(checkFont(sfntFont(new Uint8Array(6)))).toEqual({ ok: false, problem: 'noFamily' });
    const truncated = sfntFont(nameTable('Cut')).subarray(0, 40);
    expect(checkFont(truncated)).toEqual({ ok: false, problem: 'unreadable' });
    const woff2 = woff2Font(nameTable('Cut'));
    expect(checkFont(woff2.subarray(0, woff2.length - 4))).toEqual({
      ok: false,
      problem: 'unreadable',
    });
  });

  test.prop([fc.uint8Array({ maxLength: 512 })])('never throws, whatever the bytes', (bytes) => {
    expect(() => checkFont(bytes)).not.toThrow();
    for (const magic of ['wOF2', 'OTTO', 'true']) {
      const file = new Uint8Array([...new TextEncoder().encode(magic), ...bytes]);
      expect(() => checkFont(file)).not.toThrow();
    }
  });

  it('names the format by the magic alone', () => {
    expect(formatOf(new Uint8Array([0, 1, 0, 0]))).toBe('ttf');
    expect(formatOf(new TextEncoder().encode('true'))).toBe('ttf');
    expect(formatOf(new Uint8Array([0, 1]))).toBeUndefined();
  });
});

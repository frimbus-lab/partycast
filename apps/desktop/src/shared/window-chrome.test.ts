import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { isWindowChrome } from './window-chrome';

const DARK = { background: '#120f19', titleBar: '#120f19', symbol: '#f2edfa' };

describe('isWindowChrome', () => {
  it('accepts three #rrggbb colours', () => {
    expect(isWindowChrome(DARK)).toBe(true);
    expect(isWindowChrome({ background: '#ABCDEF', titleBar: '#000000', symbol: '#fff000' })).toBe(
      true,
    );
  });

  it.each([
    ['nothing', undefined],
    ['an array', ['#000000']],
    ['a missing colour', { background: '#000000', titleBar: '#000000' }],
    ['an extra field', { ...DARK, height: 40 }],
    ['a short colour', { ...DARK, symbol: '#fff' }],
    ['a named colour', { ...DARK, symbol: 'red' }],
    ['CSS', { ...DARK, symbol: '#000000; x: url(a)' }],
  ])('rejects %s', (_, value) => {
    expect(isWindowChrome(value)).toBe(false);
  });

  test.prop([fc.anything()])('accepts nothing but three colours', (value) => {
    if (isWindowChrome(value)) {
      expect(Object.values(value).every((color) => /^#[0-9a-f]{6}$/i.test(color))).toBe(true);
    }
  });
});

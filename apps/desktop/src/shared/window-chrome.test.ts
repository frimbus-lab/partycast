import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { INITIAL_CHROME, isWindowChrome } from './window-chrome';

describe('isWindowChrome', () => {
  it('accepts three #rrggbb colours', () => {
    expect(isWindowChrome(INITIAL_CHROME.dark)).toBe(true);
    expect(isWindowChrome({ background: '#ABCDEF', titleBar: '#000000', symbol: '#fff000' })).toBe(
      true,
    );
  });

  it.each([
    ['nothing', undefined],
    ['an array', ['#000000']],
    ['a missing colour', { background: '#000000', titleBar: '#000000' }],
    ['an extra field', { ...INITIAL_CHROME.dark, height: 40 }],
    ['a short colour', { ...INITIAL_CHROME.dark, symbol: '#fff' }],
    ['a named colour', { ...INITIAL_CHROME.dark, symbol: 'red' }],
    ['CSS', { ...INITIAL_CHROME.dark, symbol: '#000000; x: url(a)' }],
  ])('rejects %s', (_, value) => {
    expect(isWindowChrome(value)).toBe(false);
  });

  test.prop([fc.anything()])('accepts nothing but three colours', (value) => {
    if (isWindowChrome(value)) {
      expect(Object.values(value).every((color) => /^#[0-9a-f]{6}$/i.test(color))).toBe(true);
    }
  });
});

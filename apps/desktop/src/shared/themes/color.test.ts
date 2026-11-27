import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { contrast, type Hex, luminance, onColor, parseColor, withContrast } from './color';

const hex = fc
  .tuple(fc.nat(255), fc.nat(255), fc.nat(255))
  .map(([r, g, b]) => `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}` as Hex);

describe('parseColor', () => {
  it.each([
    ['#ABCDEF', '#abcdef'],
    ['#abc', '#aabbcc'],
    [' #123456 ', '#123456'],
    ['rgb(255, 0, 16)', '#ff0010'],
    ['rgb(1 2 3)', '#010203'],
  ])('normalizes %s to %s', (text, expected) => {
    expect(parseColor(text)).toBe(expected);
  });

  it.each([
    'red',
    '#abcd',
    '#12345g',
    'rgb(256, 0, 0)',
    'rgba(0, 0, 0, 0.5)',
    'url(x)',
    'var(--a)',
    '#000; color: red',
  ])('refuses %s', (text) => {
    expect(parseColor(text)).toBeUndefined();
  });

  test.prop([hex])('reads back its own normal form', (color) => {
    expect(parseColor(color)).toBe(color);
    expect(parseColor(color.toUpperCase())).toBe(color);
  });
});

describe('contrast', () => {
  it('follows WCAG 2.2', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(luminance('#ffffff')).toBe(1);
  });

  test.prop([hex, hex])('is symmetric and between 1 and 21', (a, b) => {
    expect(contrast(a, b)).toBeCloseTo(contrast(b, a));
    expect(contrast(a, b)).toBeGreaterThanOrEqual(1);
    expect(contrast(a, b)).toBeLessThanOrEqual(21.0001);
  });
});

describe('withContrast', () => {
  test.prop([hex, hex, fc.constantFrom(3, 4.5, 7)])(
    'reaches the ratio, or gives black or white',
    (color, background, ratio) => {
      const result = withContrast(color, background, ratio);
      const reached = contrast(result, background) >= ratio;
      expect(reached || result === '#ffffff' || result === '#000000').toBe(true);
    },
  );

  it('keeps a colour that already contrasts enough', () => {
    expect(withContrast('#ffffff', '#000000', 4.5)).toBe('#ffffff');
  });

  test.prop([hex])('puts readable text on any fill', (fill) => {
    expect(contrast(onColor(fill), fill)).toBeGreaterThanOrEqual(4.5);
  });
});

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { moveFocus, rovingIndex } from './roving';

const keys = fc.constantFrom('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End');
const orientation = fc.constantFrom('vertical', 'horizontal', 'grid') as fc.Arbitrary<
  'vertical' | 'horizontal' | 'grid'
>;

describe('roving focus', () => {
  test.prop([keys, fc.nat(30), fc.integer({ min: 1, max: 30 }), orientation, fc.boolean()])(
    'always lands on an item, or leaves focus where it is',
    (key, from, count, kind, wrap) => {
      const current = from % count;
      const next = rovingIndex(key, current, count, { orientation: kind, columns: 4, wrap });
      if (next !== undefined) {
        expect(next).toBeGreaterThanOrEqual(0);
        expect(next).toBeLessThan(count);
      }
    },
  );

  it('moves along its orientation only', () => {
    const vertical = { orientation: 'vertical' } as const;
    expect(rovingIndex('ArrowDown', 1, 5, vertical)).toBe(2);
    expect(rovingIndex('ArrowUp', 1, 5, vertical)).toBe(0);
    expect(rovingIndex('ArrowRight', 1, 5, vertical)).toBeUndefined();
    const horizontal = { orientation: 'horizontal' } as const;
    expect(rovingIndex('ArrowRight', 1, 5, horizontal)).toBe(2);
    expect(rovingIndex('ArrowLeft', 1, 5, horizontal)).toBe(0);
    expect(rovingIndex('ArrowDown', 1, 5, horizontal)).toBeUndefined();
    expect(rovingIndex('Enter', 1, 5, horizontal)).toBeUndefined();
  });

  it('stops at the ends unless it wraps, and Home and End go to either end', () => {
    expect(rovingIndex('ArrowDown', 4, 5, { orientation: 'vertical' })).toBe(4);
    expect(rovingIndex('ArrowUp', 0, 5, { orientation: 'vertical' })).toBe(0);
    expect(rovingIndex('ArrowDown', 4, 5, { orientation: 'vertical', wrap: true })).toBe(0);
    expect(rovingIndex('ArrowUp', 0, 5, { orientation: 'vertical', wrap: true })).toBe(4);
    expect(rovingIndex('Home', 3, 5, { orientation: 'vertical' })).toBe(0);
    expect(rovingIndex('End', 0, 5, { orientation: 'vertical' })).toBe(4);
    expect(rovingIndex('Home', 0, 0, { orientation: 'vertical' })).toBeUndefined();
  });

  it('moves a row at a time vertically in a grid', () => {
    const grid = { orientation: 'grid', columns: 4 } as const;
    expect(rovingIndex('ArrowDown', 1, 12, grid)).toBe(5);
    expect(rovingIndex('ArrowUp', 5, 12, grid)).toBe(1);
    expect(rovingIndex('ArrowRight', 3, 12, grid)).toBe(4);
    expect(rovingIndex('ArrowDown', 1, 12, { orientation: 'grid' })).toBe(2);
  });

  it('moves DOM focus among elements', () => {
    const buttons = ['a', 'b', 'c'].map((name) => {
      const button = document.createElement('button');
      button.textContent = name;
      document.body.append(button);
      return button;
    });
    buttons[0]?.focus();
    expect(moveFocus('ArrowRight', buttons, { orientation: 'horizontal' })).toBe(true);
    expect(document.activeElement).toBe(buttons[1]);
    expect(moveFocus('Enter', buttons, { orientation: 'horizontal' })).toBe(false);
    expect(moveFocus('End', [], { orientation: 'horizontal' })).toBe(false);
    for (const button of buttons) {
      button.remove();
    }
  });
});

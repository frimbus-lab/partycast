import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  BOTTOM_SLACK_PX,
  firstVisibleMessage,
  isAtBottom,
  LOAD_MARGIN_PX,
  lastVisibleMessage,
  nearBottom,
  nearTop,
  type RowBox,
  topAnchor,
} from './scroll';

/** Rows stacked top to bottom, with the given heights. */
function stack(heights: readonly number[]): RowBox[] {
  let top = 0;
  return heights.map((height, index) => {
    const row = { key: `row-${index}`, top, height };
    top += height;
    return row;
  });
}

const heights = fc.array(fc.integer({ min: 1, max: 400 }), { minLength: 1, maxLength: 80 });

describe('scroll arithmetic', () => {
  it('knows the bottom and both loading margins', () => {
    const viewport = { scrollHeight: 5000, clientHeight: 600 };
    expect(isAtBottom({ ...viewport, scrollTop: 4400 - BOTTOM_SLACK_PX })).toBe(true);
    expect(isAtBottom({ ...viewport, scrollTop: 4400 - BOTTOM_SLACK_PX - 1 })).toBe(false);
    expect(nearTop({ ...viewport, scrollTop: LOAD_MARGIN_PX })).toBe(true);
    expect(nearTop({ ...viewport, scrollTop: LOAD_MARGIN_PX + 1 })).toBe(false);
    expect(nearBottom({ ...viewport, scrollTop: 4400 - LOAD_MARGIN_PX })).toBe(true);
    expect(nearBottom({ ...viewport, scrollTop: 4400 - LOAD_MARGIN_PX - 1 })).toBe(false);
  });

  test.prop([heights, fc.nat()])(
    'anchors on the first row still visible at the top',
    (sizes, at) => {
      const rows = stack(sizes);
      const total = sizes.reduce((sum, size) => sum + size, 0);
      const scrollTop = at % total;
      const anchor = topAnchor(rows, scrollTop);
      const expected = rows.find((row) => row.top + row.height > scrollTop);
      expect(anchor).toEqual({ key: expected?.key, offset: (expected?.top ?? 0) - scrollTop });
    },
  );

  test.prop([heights, fc.nat()])(
    'counts as seen the newest message that reached the viewport',
    (sizes, at) => {
      const rows = stack(sizes).map((row, index) => ({ ...row, key: `message-${index + 1}` }));
      const total = sizes.reduce((sum, size) => sum + size, 0);
      const bottom = (at % total) + 1;
      const expected = rows.filter((row) => row.top < bottom).at(-1);
      expect(lastVisibleMessage(rows, bottom)).toBe(Number(expected?.key.split('-')[1]));
    },
  );

  it('finds the reader’s place: the first message below the top of the viewport', () => {
    const rows = [
      { key: 'message-3', top: 0, height: 40 },
      { key: 'day-2026-01-15', top: 40, height: 20 },
      { key: 'message-4', top: 60, height: 40 },
    ];
    expect(firstVisibleMessage(rows, 10)).toBe(3);
    expect(firstVisibleMessage(rows, 40)).toBe(4);
    expect(firstVisibleMessage(rows, 100)).toBeUndefined();
  });

  it('skips dividers and messages being sent when counting what was seen', () => {
    const rows = [
      { key: 'day-2026-01-15', top: 0, height: 20 },
      { key: 'message-4', top: 20, height: 40 },
      { key: 'unread', top: 60, height: 20 },
      { key: 'pending-1', top: 80, height: 40 },
    ];
    expect(lastVisibleMessage(rows, 200)).toBe(4);
    expect(lastVisibleMessage(rows, 10)).toBeUndefined();
    expect(topAnchor([], 0)).toBeUndefined();
  });
});

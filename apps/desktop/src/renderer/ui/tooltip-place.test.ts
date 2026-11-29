import { describe, expect, it } from 'vitest';

import { GAP, placeTooltip } from './tooltip-place';

const viewport = { width: 800, height: 600 };
const tooltip = { width: 100, height: 20 };
const control = { top: 100, left: 300, width: 40, height: 40 };

describe('placing a tooltip', () => {
  it('puts it on the side asked for, centred on the control', () => {
    expect(placeTooltip({ control, tooltip, viewport }, 'top')).toEqual({
      top: 100 - 20 - GAP,
      left: 270,
      side: 'top',
    });
    expect(placeTooltip({ control, tooltip, viewport }, 'bottom').top).toBe(140 + GAP);
    expect(placeTooltip({ control, tooltip, viewport }, 'right')).toEqual({
      top: 110,
      left: 340 + GAP,
      side: 'right',
    });
    expect(placeTooltip({ control, tooltip, viewport }, 'left').left).toBe(300 - 100 - GAP);
  });

  it('flips to the other side when only that one has room', () => {
    const atTop = { ...control, top: 4 };
    expect(placeTooltip({ control: atTop, tooltip, viewport }, 'top').side).toBe('bottom');
    const atEnd = { ...control, left: 740 };
    expect(placeTooltip({ control: atEnd, tooltip, viewport }, 'right').side).toBe('left');
  });

  it('keeps it inside the window when neither side fits', () => {
    const wide = { width: 900, height: 20 };
    const placed = placeTooltip({ control, tooltip: wide, viewport }, 'top');
    expect(placed.side).toBe('top');
    expect(placed.left).toBe(4);
    const nearEdge = { ...control, left: 0, width: 10 };
    expect(placeTooltip({ control: nearEdge, tooltip, viewport }, 'bottom').left).toBe(4);
  });
});

// Where a tooltip goes: beside its control on the side asked for, flipped to the other
// side when there is no room, and kept inside the window. Pure, so it is tested without
// layout.

export type Side = 'top' | 'bottom' | 'left' | 'right';

export interface Box {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Box {
  readonly top: number;
  readonly left: number;
}

export interface Placement {
  readonly top: number;
  readonly left: number;
  readonly side: Side;
}

/** The space between a control and its tooltip, and the window's edge kept clear. */
export const GAP = 8;
const EDGE = 4;

const OPPOSITE: Readonly<Record<Side, Side>> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
};

function at(control: Rect, tooltip: Box, side: Side): { top: number; left: number } {
  const middleX = control.left + (control.width - tooltip.width) / 2;
  const middleY = control.top + (control.height - tooltip.height) / 2;
  switch (side) {
    case 'top':
      return { top: control.top - tooltip.height - GAP, left: middleX };
    case 'bottom':
      return { top: control.top + control.height + GAP, left: middleX };
    case 'left':
      return { top: middleY, left: control.left - tooltip.width - GAP };
    case 'right':
      return { top: middleY, left: control.left + control.width + GAP };
  }
}

function fits(spot: { top: number; left: number }, tooltip: Box, viewport: Box): boolean {
  return (
    spot.top >= EDGE &&
    spot.left >= EDGE &&
    spot.top + tooltip.height <= viewport.height - EDGE &&
    spot.left + tooltip.width <= viewport.width - EDGE
  );
}

const clamp = (value: number, size: number, room: number) =>
  Math.max(EDGE, Math.min(value, room - size - EDGE));

export interface Measures {
  readonly control: Rect;
  readonly tooltip: Box;
  readonly viewport: Box;
}

/** Where the tooltip goes for `side`, or the opposite side if only that one fits. */
export function placeTooltip({ control, tooltip, viewport }: Measures, side: Side): Placement {
  const wanted = at(control, tooltip, side);
  const other = OPPOSITE[side];
  const flipped = at(control, tooltip, other);
  const useOther = !fits(wanted, tooltip, viewport) && fits(flipped, tooltip, viewport);
  const spot = useOther ? flipped : wanted;
  return {
    top: clamp(spot.top, tooltip.height, viewport.height),
    left: clamp(spot.left, tooltip.width, viewport.width),
    side: useOther ? other : side,
  };
}

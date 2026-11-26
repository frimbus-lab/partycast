// Keyboard movement inside composite widgets (WAI-ARIA Authoring Practices): which item
// an arrow, Home or End key moves focus to. Pure, so every widget that keeps a roving
// focus (toolbars, menus, listboxes, the reaction grid and the message feed) moves the
// same way.

export interface RovingOptions {
  /** Which arrows move: up and down, left and right, or both in a grid. */
  readonly orientation: 'vertical' | 'horizontal' | 'grid';
  /** Items per row, for a grid. */
  readonly columns?: number;
  /** Whether moving past either end comes back at the other. */
  readonly wrap?: boolean;
}

/** Arrow steps by orientation; a grid's vertical steps are a row long. */
function stepOf(key: string, options: RovingOptions): number | undefined {
  const columns = options.orientation === 'grid' ? Math.max(1, options.columns ?? 1) : 1;
  const vertical = options.orientation !== 'horizontal';
  const horizontal = options.orientation !== 'vertical';
  switch (key) {
    case 'ArrowDown':
      return vertical ? columns : undefined;
    case 'ArrowUp':
      return vertical ? -columns : undefined;
    case 'ArrowRight':
      return horizontal ? 1 : undefined;
    case 'ArrowLeft':
      return horizontal ? -1 : undefined;
    default:
      return undefined;
  }
}

/**
 * The index `key` moves to from `current` among `count` items, or `undefined` when the
 * key does not move focus (or there is nothing to move to).
 */
export function rovingIndex(
  key: string,
  current: number,
  count: number,
  options: RovingOptions,
): number | undefined {
  if (count <= 0) {
    return undefined;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return count - 1;
  }
  const step = stepOf(key, options);
  if (step === undefined) {
    return undefined;
  }
  const next = current + step;
  if (options.wrap) {
    return ((next % count) + count) % count;
  }
  return Math.min(Math.max(next, 0), count - 1);
}

/** Moves focus among `items` from the focused one, if `key` moves it; returns whether it did. */
export function moveFocus(
  key: string,
  items: readonly HTMLElement[],
  options: RovingOptions,
): boolean {
  const current = items.indexOf(document.activeElement as HTMLElement);
  const next = rovingIndex(key, Math.max(current, 0), items.length, options);
  const target = next === undefined ? undefined : items[next];
  if (!target) {
    return false;
  }
  target.focus();
  return true;
}

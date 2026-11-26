// Scroll arithmetic for the message list, kept pure so it is tested without layout:
// where the ends are, which row is at the top of the viewport (so loading older history
// never moves what the reader is looking at), and which messages the reader has seen.
// `scroll-mode.ts` decides where the view goes.

/** Within this many pixels of the end counts as at the bottom. */
export const BOTTOM_SLACK_PX = 32;
/** Within this many pixels of either end, the next page loads. */
export const LOAD_MARGIN_PX = 600;

export interface Viewport {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

/** A row by its key, and how far its top was below the top of the viewport. */
export interface Anchor {
  readonly key: string;
  readonly offset: number;
}

export interface RowBox {
  readonly key: string;
  /** Offset from the top of the scrolled content. */
  readonly top: number;
  readonly height: number;
}

export function distanceFromBottom({ scrollTop, scrollHeight, clientHeight }: Viewport): number {
  return Math.max(0, scrollHeight - clientHeight - scrollTop);
}

export function isAtBottom(viewport: Viewport): boolean {
  return distanceFromBottom(viewport) <= BOTTOM_SLACK_PX;
}

export function nearTop(viewport: Viewport): boolean {
  return viewport.scrollTop <= LOAD_MARGIN_PX;
}

export function nearBottom(viewport: Viewport): boolean {
  return distanceFromBottom(viewport) <= LOAD_MARGIN_PX;
}

/**
 * The first row still visible at the top of the viewport, found by binary search over
 * rows in document order, with its offset.
 */
export function topAnchor(rows: readonly RowBox[], scrollTop: number): Anchor | undefined {
  let low = 0;
  let high = rows.length - 1;
  let found: RowBox | undefined;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const row = rows[middle] as RowBox;
    if (row.top + row.height > scrollTop) {
      found = row;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return found && { key: found.key, offset: found.top - scrollTop };
}

/** The first message any part of which is below the top of the viewport. */
export function firstVisibleMessage(
  rows: readonly RowBox[],
  scrollTop: number,
): number | undefined {
  const row = rows.find(
    (box) => box.top + box.height > scrollTop && box.key.startsWith('message-'),
  );
  return row ? Number(row.key.slice('message-'.length)) : undefined;
}

/**
 * The newest message any part of which is inside the viewport, which ends at
 * `viewportBottom`: rows above the viewport were passed, so they count as seen too.
 * Message rows are keyed `message-<id>`; other rows are skipped.
 */
export function lastVisibleMessage(
  rows: readonly RowBox[],
  viewportBottom: number,
): number | undefined {
  let newest: number | undefined;
  for (const row of rows) {
    if (row.top >= viewportBottom) {
      break;
    }
    const match = /^message-(\d+)$/.exec(row.key);
    if (match) {
      newest = Number(match[1]);
    }
  }
  return newest;
}

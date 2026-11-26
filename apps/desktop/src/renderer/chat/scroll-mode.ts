// How the message list scrolls, as a small state machine (pure, so it is tested without
// layout). A channel with unread messages opens anchored at the first of them; one
// without opens at the bottom, following the conversation. Scrolling by hand switches to
// browsing, unless it lands at the live end; jumping to the present follows again.
//
// - `unread`: the unread divider stays near the top of the viewport, with a little of
//   the conversation before it, however the content around it changes.
// - `following`: the view stays at the bottom, so arriving messages scroll into view.
// - `browsing`: the row at the top of the viewport stays where it is.
//
// Whenever the view comes to rest at the live end (the bottom, with nothing newer to
// load), from either of the other modes, it follows from there.

import type { Anchor, Viewport } from './scroll';

export type ScrollMode = 'unread' | 'following' | 'browsing';

export type ScrollEvent =
  /** The channel opened, with or without unread messages. */
  | { readonly type: 'open'; readonly unread: boolean }
  /** The reader scrolled, by wheel, keyboard or scrollbar. */
  | { readonly type: 'userScroll'; readonly atBottom: boolean; readonly atLiveEnd: boolean }
  /** The keeper placed the view after the rows changed. */
  | { readonly type: 'settled'; readonly atBottom: boolean; readonly atLiveEnd: boolean }
  | { readonly type: 'jumpToPresent' }
  | { readonly type: 'jumpToUnread' }
  | { readonly type: 'jumpToMessage' };

/** Context kept above the unread divider when the view is anchored at it. */
export const UNREAD_CONTEXT_PX = 48;

export function openingMode(unread: boolean): ScrollMode {
  return unread ? 'unread' : 'following';
}

export function nextMode(mode: ScrollMode, event: ScrollEvent): ScrollMode {
  switch (event.type) {
    case 'open':
      return openingMode(event.unread);
    case 'userScroll':
      return event.atBottom && event.atLiveEnd ? 'following' : 'browsing';
    case 'settled':
      // The view rests at the live end, however it got there: follow from here.
      return event.atBottom && event.atLiveEnd ? 'following' : mode;
    case 'jumpToPresent':
      return 'following';
    case 'jumpToUnread':
      return 'unread';
    case 'jumpToMessage':
      return 'browsing';
    default:
      return mode;
  }
}

/** Where the rows are now: the unread divider's top and the remembered row's top, if shown. */
export interface Layout {
  readonly viewport: Viewport;
  readonly dividerTop: number | undefined;
  readonly anchor: Anchor | undefined;
  /** Where the remembered row's top is now. */
  readonly anchorTop: number | undefined;
}

/**
 * Where the view belongs in `mode` after the rows changed, or `undefined` to leave it.
 * Anchored at the unread position without a divider (the new messages are all the
 * reader's own), it follows the bottom.
 */
export function scrollTarget(mode: ScrollMode, layout: Layout): number | undefined {
  const { viewport } = layout;
  const bottom = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  if (mode === 'unread' && layout.dividerTop !== undefined) {
    return clamp(layout.dividerTop - UNREAD_CONTEXT_PX, bottom);
  }
  if (mode !== 'browsing') {
    return bottom;
  }
  if (layout.anchor && layout.anchorTop !== undefined) {
    return clamp(layout.anchorTop - layout.anchor.offset, bottom);
  }
  return undefined;
}

function clamp(value: number, max: number): number {
  return Math.min(Math.max(0, value), max);
}

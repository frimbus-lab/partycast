// Applies the scroll mode (`scroll-mode.ts`) to the message list's DOM: after every change
// of rows or mode, and whenever the content resizes, it puts the view where the mode says.
// It tells the reader's own scrolling apart from its own, so only the reader leaves a
// mode by scrolling. It also reports which messages are visible, whether the unread
// divider is above the viewport, and when the reader nears either end.

import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';

import {
  firstVisibleMessage,
  isAtBottom,
  lastVisibleMessage,
  nearBottom,
  nearTop,
  type RowBox,
  topAnchor,
  type Viewport,
} from './scroll';
import { type ScrollEvent, type ScrollMode, scrollTarget } from './scroll-mode';
import type { ScrollRequest } from './useChat';

export interface ScrollKeeperSource {
  readonly scroller: RefObject<HTMLElement | null>;
  /** Changes whenever the rows do. */
  readonly rows: unknown;
  readonly mode: ScrollMode;
  readonly dispatch: (event: ScrollEvent) => void;
  /** A message to bring into view after the next render, once. */
  readonly request: ScrollRequest | undefined;
  readonly hasNewer: boolean;
  /** Set to the message at the reader's place: the first visible, else the newest seen. */
  readonly place: RefObject<number | undefined>;
  readonly nearTop: () => void;
  readonly nearBottom: () => void;
}

export interface ScrollStatus {
  readonly atBottom: boolean;
  readonly dividerAbove: boolean;
  /** The newest message the reader has on screen (or scrolled past). */
  readonly lastVisible: number | undefined;
}

const initialStatus: ScrollStatus = {
  atBottom: true,
  dividerAbove: false,
  lastVisible: undefined,
};

/** What the keeper remembers between renders. */
interface Memory {
  mode: ScrollMode;
  anchor: ReturnType<typeof topAnchor>;
  /** The scroll position the keeper itself last set, until its scroll event arrives. */
  placed: number | undefined;
  revealed: number;
}

export function useScrollKeeper(source: ScrollKeeperSource) {
  const { scroller, rows, mode, request } = source;
  const memory = useRef<Memory>({ mode, anchor: undefined, placed: undefined, revealed: 0 });
  memory.current.mode = mode;
  const [status, setStatus] = useState<ScrollStatus>(initialStatus);
  const observe = useObserver(source, memory, setStatus);
  useResizePlacement(scroller, memory, observe);
  // biome-ignore lint/correctness/useExhaustiveDependencies: new rows and modes are the trigger; the effect reads them from the DOM.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element) {
      place(element, memory.current);
      if (request && request.serial !== memory.current.revealed) {
        memory.current.revealed = request.serial;
        reveal(element, memory.current, request.key);
      }
      observe(false);
    }
  }, [scroller, rows, mode, request, observe]);
  return { status, onScroll: () => observe(true) };
}

/**
 * Reads where the reader is after a scroll or a render. A scroll the keeper did not cause
 * is the reader's, and may change the mode.
 */
function useObserver(
  source: ScrollKeeperSource,
  memory: RefObject<Memory>,
  setStatus: (change: (status: ScrollStatus) => ScrollStatus) => void,
) {
  const latest = useRef(source);
  latest.current = source;
  const { scroller } = source;
  return useCallback(
    (scrolled: boolean) => {
      const element = scroller.current;
      if (!element) {
        return;
      }
      const viewport = viewportOf(element);
      const boxes = rowBoxes(element);
      const atBottom = isAtBottom(viewport);
      const user = scrolled && !wasPlaced(memory.current, viewport.scrollTop);
      const type = user ? 'userScroll' : 'settled';
      latest.current.dispatch({ type, atBottom, atLiveEnd: !latest.current.hasNewer });
      memory.current.anchor = topAnchor(boxes, viewport.scrollTop);
      const lastVisible = lastVisibleMessage(boxes, viewport.scrollTop + viewport.clientHeight);
      latest.current.place.current = firstVisibleMessage(boxes, viewport.scrollTop) ?? lastVisible;
      const dividerAbove = isDividerAbove(element);
      setStatus((now) => nextStatus(now, { atBottom, dividerAbove, lastVisible }));
      loadMore(viewport, latest.current);
    },
    [scroller, memory, setStatus],
  );
}

function loadMore(viewport: Viewport, source: ScrollKeeperSource): void {
  if (nearTop(viewport)) {
    source.nearTop();
  }
  if (nearBottom(viewport)) {
    source.nearBottom();
  }
}

/** Whether a scroll event reports the position the keeper set, which it then forgets. */
function wasPlaced(memory: Memory, scrollTop: number): boolean {
  const placed = memory.placed;
  memory.placed = undefined;
  return placed !== undefined && Math.abs(placed - scrollTop) < 2;
}

/**
 * Rows change height after they first render (off-screen rows are laid out lazily, with an
 * estimated size), and the window changes size: either way the view goes back where the
 * mode says, and what is visible is read again, so marking read keeps up.
 */
function useResizePlacement(
  scroller: RefObject<HTMLElement | null>,
  memory: RefObject<Memory>,
  observe: (scrolled: boolean) => void,
) {
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) {
      return;
    }
    const resized = () => {
      place(element, memory.current);
      observe(false);
    };
    window.addEventListener('resize', resized);
    // jsdom, which runs the component tests, has no ResizeObserver.
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resized);
    for (const target of [element, element.firstElementChild]) {
      if (target) {
        observer?.observe(target);
      }
    }
    return () => {
      window.removeEventListener('resize', resized);
      observer?.disconnect();
    };
  }, [scroller, memory, observe]);
}

interface Observed {
  readonly atBottom: boolean;
  readonly dividerAbove: boolean;
  readonly lastVisible: number | undefined;
}

function nextStatus(now: ScrollStatus, next: Observed): ScrollStatus {
  const same =
    next.atBottom === now.atBottom &&
    next.dividerAbove === now.dividerAbove &&
    next.lastVisible === now.lastVisible;
  return same ? now : next;
}

function viewportOf(element: HTMLElement): Viewport {
  const { scrollTop, scrollHeight, clientHeight } = element;
  return { scrollTop, scrollHeight, clientHeight };
}

/** Each row's box, in scrolled-content coordinates. */
function rowBoxes(element: HTMLElement): RowBox[] {
  const origin = element.getBoundingClientRect().top - element.scrollTop;
  return [...element.querySelectorAll<HTMLElement>('[data-key]')].map((row) => {
    const box = row.getBoundingClientRect();
    return { key: row.dataset.key ?? '', top: box.top - origin, height: box.height };
  });
}

/** Row keys are made of letters, digits and dashes, so they need no escaping. */
function rowElement(element: HTMLElement, key: string): HTMLElement | null {
  return element.querySelector<HTMLElement>(`[data-key="${key}"]`);
}

function rowTop(element: HTMLElement, key: string | undefined): number | undefined {
  const row = key === undefined ? null : rowElement(element, key);
  if (!row) {
    return undefined;
  }
  return row.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
}

/** Puts the view where the mode says, remembering the position as the keeper's own. */
function place(element: HTMLElement, memory: Memory): void {
  const target = scrollTarget(memory.mode, {
    viewport: viewportOf(element),
    dividerTop: rowTop(element, 'unread'),
    anchor: memory.anchor,
    anchorTop: rowTop(element, memory.anchor?.key),
  });
  if (target !== undefined && Math.abs(target - element.scrollTop) >= 1) {
    element.scrollTop = target;
    memory.placed = element.scrollTop;
  }
}

/** Brings a message the reader jumped to into the middle of the view. */
function reveal(element: HTMLElement, memory: Memory, key: string): void {
  const row = rowElement(element, key);
  // jsdom, which runs the component tests, has no scrollIntoView.
  if (typeof row?.scrollIntoView === 'function') {
    const before = element.scrollTop;
    row.scrollIntoView({ block: 'center' });
    memory.placed = element.scrollTop === before ? memory.placed : element.scrollTop;
  }
}

/** Whether the unread divider is above the viewport. */
function isDividerAbove(element: HTMLElement): boolean {
  const divider = rowElement(element, 'unread');
  const top = element.getBoundingClientRect().top;
  return divider !== null && divider.getBoundingClientRect().bottom <= top;
}

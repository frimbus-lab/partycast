// Keyboard and context-menu listeners attached to an element through a ref, for widgets
// whose role is not an interactive HTML element (toolbars, feeds, focusable articles).

import { type RefObject, useEffect, useRef } from 'react';

export function useElementEvent<K extends 'keydown' | 'contextmenu' | 'focusin'>(
  ref: RefObject<HTMLElement | null>,
  type: K,
  handler: (event: HTMLElementEventMap[K]) => void,
): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    const listener = (event: HTMLElementEventMap[K]) => latest.current(event);
    node.addEventListener(type, listener);
    return () => node.removeEventListener(type, listener);
  }, [ref, type]);
}

export function useKeyDown(
  ref: RefObject<HTMLElement | null>,
  handler: (event: KeyboardEvent) => void,
): void {
  useElementEvent(ref, 'keydown', handler);
}

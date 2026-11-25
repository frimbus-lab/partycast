// Moves focus to a screen when it replaces another, so keyboard and screen-reader users
// land in it rather than on a control that disappeared. A screen whose job is one field
// focuses that field itself; otherwise its heading (or its main region) takes focus.

import { type RefObject, useEffect } from 'react';

export function useScreenFocus(screen: string, container: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = container.current;
    if (!root || !screen || root.contains(document.activeElement)) {
      return;
    }
    const target = root.querySelector<HTMLElement>('h1') ?? root.querySelector<HTMLElement>('main');
    target?.focus();
  }, [screen, container]);
}

/** A stable name for the screen `view` shows; a change of it moves focus. */
export function screenKey(view: {
  readonly kind: string;
  readonly origin?: string;
  readonly link?: string;
}): string {
  return [view.kind, view.origin ?? view.link ?? ''].join(' ');
}

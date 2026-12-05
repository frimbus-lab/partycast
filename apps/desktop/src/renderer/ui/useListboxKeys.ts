// The keys of a combobox's field (WAI-ARIA combobox pattern): the field keeps focus, Up
// and Down move the active option of its listbox, wrapping, and Enter chooses it. Used
// by the quick switcher and the settings search; the options' ids are `<list>-<index>`.

import { type KeyboardEvent, useState } from 'react';

export interface ListboxKeys {
  /** The active option's index, kept within the results. */
  readonly shown: number;
  keyDown(event: KeyboardEvent): void;
  /** Makes the first option active again, as when the query changes. */
  reset(): void;
}

export function useListboxKeys<T>(results: readonly T[], choose: (item: T) => void): ListboxKeys {
  const [active, setActive] = useState(0);
  const shown = Math.min(active, Math.max(0, results.length - 1));
  const keyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const item = results[shown];
    if (step !== undefined) {
      event.preventDefault();
      setActive((shown + step + results.length) % Math.max(1, results.length));
    } else if (event.key === 'Enter' && item !== undefined && !event.nativeEvent.isComposing) {
      event.preventDefault();
      choose(item);
    }
  };
  return { shown, keyDown, reset: () => setActive(0) };
}

/** The field's combobox attributes, for a listbox `list` holding `count` options. */
export function comboboxProps(list: string, keys: ListboxKeys, count: number) {
  return {
    role: 'combobox',
    'aria-expanded': count > 0,
    'aria-controls': list,
    'aria-autocomplete': 'list',
    'aria-activedescendant': count > 0 ? `${list}-${keys.shown}` : undefined,
    onKeyDown: keys.keyDown,
  } as const;
}

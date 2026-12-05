// A button that opens a menu below it (the WAI-ARIA menu button pattern), on the Menu
// primitive: Enter, Space or a click opens it with focus on the first item, and closing it
// returns focus to the button. The entries are built when it opens, so they show the
// state of that moment.

import { type ReactNode, useRef, useState } from 'react';

import { Menu, type MenuEntry, type MenuPlacement, placementBelow } from './Menu';
import { returnFocus } from './return-focus';
import { Tooltip } from './Tooltip';

export interface MenuTrigger {
  /** The button's accessible name, also shown as its tooltip. */
  readonly label: string;
  /** What the button shows: an icon, text, or both. */
  readonly content: ReactNode;
  readonly className?: string;
}

export interface DropdownMenuProps {
  readonly trigger: MenuTrigger;
  /** The menu's accessible name. */
  readonly label: string;
  entries(): readonly MenuEntry[];
}

/** A click this soon after the menu closed on the press that began it only closes it. */
const REOPEN_AFTER = 300;

export function DropdownMenu({ trigger, label, entries }: DropdownMenuProps) {
  const menu = useMenuOpen();
  return (
    <>
      <Tooltip content={trigger.label} side="bottom">
        <button
          type="button"
          className={trigger.className ?? 'icon-button icon-button--small'}
          aria-label={trigger.label}
          aria-haspopup="menu"
          aria-expanded={menu.at !== undefined}
          onClick={(event) => menu.toggle(event.currentTarget)}
        >
          {trigger.content}
        </button>
      </Tooltip>
      {menu.at ? (
        <Menu options={{ label, entries: entries(), at: menu.at, close: menu.close }} />
      ) : null}
    </>
  );
}

/**
 * Where the menu is open, if it is, and opening and closing it from its button. `before`,
 * if given, runs first when opening, such as listing what the menu offers; the menu opens
 * once it settles, either way, unless a second press meanwhile cancelled it.
 */
export function useMenuOpen() {
  const [open, setOpen] = useState<{ at: MenuPlacement; opener: HTMLElement }>();
  const closedAt = useRef(Number.NEGATIVE_INFINITY);
  const opening = useRef(false);
  const close = (restore: boolean) => {
    setOpen(undefined);
    closedAt.current = restore ? Number.NEGATIVE_INFINITY : performance.now();
    if (restore) {
      returnFocus(open?.opener);
    }
  };
  const toggle = (opener: HTMLElement, before?: () => Promise<void>) => {
    if (performance.now() - closedAt.current <= REOPEN_AFTER || endOpening(opening)) {
      return;
    }
    if (open || !before) {
      setOpen((was) => (was ? undefined : { at: placementBelow(opener), opener }));
      return;
    }
    opening.current = true;
    const show = () => endOpening(opening) && setOpen({ at: placementBelow(opener), opener });
    void before().then(show, show);
  };
  return { at: open?.at, toggle, close };
}

/** Whether an opening was under way, which this ends: a second press, or its menu shown. */
function endOpening(opening: { current: boolean }): boolean {
  const was = opening.current;
  opening.current = false;
  return was;
}

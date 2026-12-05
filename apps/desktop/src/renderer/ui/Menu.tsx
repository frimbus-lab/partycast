// A context or popup menu (WAI-ARIA menu pattern): focus starts on the first item, the
// arrows, Home and End move between items, Enter or Space activates one, and Escape, Tab
// or a click outside closes the menu. Closing with the keyboard, or by choosing an item,
// returns focus to the element that opened it.

import {
  Fragment,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { Icon, type LucideIcon } from './Icon';
import { onPointerOutside } from './outside';
import { moveFocus } from './roving';

/** What the person did to choose an item: Shift+click skips a confirmation. */
export interface Choice {
  readonly shiftKey: boolean;
}

/** An item that shows whether it is chosen. */
interface Checkable {
  readonly key: string;
  readonly label: string;
  readonly checked: boolean;
  select(choice: Choice): void;
}

export type MenuEntry =
  | {
      readonly kind: 'item';
      readonly key: string;
      readonly label: string;
      /** Drawn before the label. */
      readonly icon?: LucideIcon;
      readonly danger?: boolean;
      select(choice: Choice): void;
    }
  /** One of a group. */
  | ({ readonly kind: 'radio' } & Checkable)
  /** A setting, on or off. */
  | ({ readonly kind: 'checkbox' } & Checkable)
  | { readonly kind: 'separator'; readonly key: string }
  /** Names the items after it, for a screen reader too. */
  | { readonly kind: 'heading'; readonly key: string; readonly label: string };

export interface MenuPlacement {
  /** Viewport coordinates of the menu's top left corner. */
  readonly x: number;
  readonly y: number;
  /** Where the menu's bottom goes instead when it does not fit below: its opener's top. */
  readonly above?: number;
}

export interface MenuOptions {
  readonly label: string;
  readonly entries: readonly MenuEntry[];
  readonly at: MenuPlacement;
  /** Called when the menu closes; `restore` says whether focus goes back to the opener. */
  close(restore: boolean): void;
}

export function Menu({ options }: { options: MenuOptions }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(options.close);
  close.current = options.close;
  const at = useOnScreen(ref, options.at);
  useMenuKeys(ref, close);
  const choose = (entry: Extract<MenuEntry, { select: unknown }>, choice: Choice) => {
    close.current(true);
    entry.select(choice);
  };
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={options.label}
      className="menu"
      style={{ left: at.x, top: at.y }}
    >
      {options.entries.map((entry) => (
        <Fragment key={entry.key}>
          <MenuRow entry={entry} choose={choose} />
        </Fragment>
      ))}
    </div>
  );
}

type Choose = (entry: Extract<MenuEntry, { select: unknown }>, choice: Choice) => void;

function MenuRow({ entry, choose }: { entry: MenuEntry; choose: Choose }) {
  if (entry.kind === 'separator') {
    return <hr className="menu__separator" />;
  }
  if (entry.kind === 'heading') {
    return (
      <div role="presentation" className="menu__heading">
        {entry.label}
      </div>
    );
  }
  return <MenuItem entry={entry} choose={choose} />;
}

/** An item, or a radio or check item whose state shows as a filled ring or box. */
function MenuItem({
  entry,
  choose,
}: {
  entry: Extract<MenuEntry, { select: unknown }>;
  choose: Choose;
}) {
  const select = (event: ReactMouseEvent) => choose(entry, { shiftKey: event.shiftKey });
  if (entry.kind === 'radio') {
    return (
      <button
        type="button"
        role="menuitemradio"
        aria-checked={entry.checked}
        tabIndex={-1}
        className="menu__item menu__item--radio"
        onClick={select}
      >
        {entry.label}
      </button>
    );
  }
  if (entry.kind === 'checkbox') {
    return (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={entry.checked}
        tabIndex={-1}
        className="menu__item menu__item--check"
        onClick={select}
      >
        {entry.label}
      </button>
    );
  }
  const className = entry.danger ? 'menu__item menu__item--danger' : 'menu__item';
  return (
    <button type="button" role="menuitem" tabIndex={-1} className={className} onClick={select}>
      {entry.icon ? <Icon icon={entry.icon} /> : null}
      {entry.label}
    </button>
  );
}

/** Focuses the first item, then moves, activates and closes with the keyboard. */
function useMenuKeys(
  ref: RefObject<HTMLDivElement | null>,
  close: RefObject<(restore: boolean) => void>,
) {
  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    const items = () => [...node.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    items()[0]?.focus();
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        close.current(true);
      } else if (moveFocus(event.key, items(), { orientation: 'vertical', wrap: true })) {
        event.preventDefault();
      }
    };
    node.addEventListener('keydown', keyDown);
    const stopOutside = onPointerOutside(node, () => close.current(false));
    return () => {
      node.removeEventListener('keydown', keyDown);
      stopOutside();
    };
  }, [ref, close]);
}

/**
 * `at`, above its opener if it does not fit below, then moved left or up as far as needed
 * for the whole menu to stay in the window.
 */
function useOnScreen(ref: RefObject<HTMLElement | null>, at: MenuPlacement): MenuPlacement {
  const [placed, setPlaced] = useState(at);
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    const width = box?.width ?? 0;
    const height = box?.height ?? 0;
    const fits = at.y + height <= window.innerHeight;
    const y = fits || at.above === undefined ? at.y : at.above - height;
    setPlaced({
      x: Math.max(0, Math.min(at.x, window.innerWidth - width)),
      y: Math.max(0, Math.min(y, window.innerHeight - height)),
    });
  }, [ref, at]);
  return placed;
}

/** Where a menu opened from `element` goes: just below it, or just above if it must. */
export function placementBelow(element: Element): MenuPlacement {
  const box = element.getBoundingClientRect();
  return { x: box.left, y: box.bottom, above: box.top };
}

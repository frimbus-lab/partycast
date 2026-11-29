// A styled tooltip for a control (WAI-ARIA tooltip pattern), in place of the native
// `title`, which is slow, unthemed and never shows on keyboard focus. It shows when the
// pointer rests on the control (after a short delay, none when moving from another
// tooltip) or when the control takes keyboard focus, and hides when the pointer leaves,
// focus moves, the control is pressed, or on Escape. It names nothing new: an icon-only
// control keeps its own accessible name, and the tooltip describes the control only when
// it says something else.

import {
  cloneElement,
  type ReactElement,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

import { type Box, placeTooltip, type Side } from './tooltip-place';

export type { Side };

/** How long the pointer rests before a tooltip shows. */
export const TOOLTIP_DELAY = 400;
/** A tooltip that shows this soon after another hid skips the delay. */
const SKIP_DELAY = 300;
let lastHidden = Number.NEGATIVE_INFINITY;

interface TriggerProps {
  readonly 'aria-describedby'?: string;
}

export interface TooltipProps {
  /** What the tooltip says. */
  readonly content: string;
  /** Where it shows, if there is room: above the control by default. */
  readonly side?: Side;
  /** One element that can take focus, such as a button. */
  readonly children: ReactElement<TriggerProps>;
}

export function Tooltip({ content, side = 'top', children }: TooltipProps) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const { shown, show, hide } = useShown();
  const describes = shown && !namedBy(anchor, content);
  const trigger = describes ? cloneElement(children, { 'aria-describedby': id }) : children;
  return (
    // The wrapper only hears its control's own events; the control is what is used.
    // biome-ignore lint/a11y/noStaticElementInteractions: it takes no input of its own
    <span
      ref={anchor}
      className="tooltip-anchor"
      onMouseEnter={() => show(Date.now() - lastHidden < SKIP_DELAY ? 0 : TOOLTIP_DELAY)}
      onMouseLeave={hide}
      onFocus={(event) => focusVisible(event.target) && show(0)}
      onBlur={hide}
      onPointerDown={hide}
    >
      {trigger}
      {shown ? <Bubble tooltip={{ id, content, side }} anchor={anchor} hide={hide} /> : null}
    </span>
  );
}

/** Whether the control is already named by what the tooltip says. */
function namedBy(anchor: RefObject<HTMLElement | null>, content: string): boolean {
  const control = anchor.current?.firstElementChild;
  const name = control?.getAttribute('aria-label') ?? control?.textContent ?? '';
  return name.trim() === content.trim();
}

/** Focus from the keyboard, not from a click; where `:focus-visible` is unknown, any. */
function focusVisible(element: Element): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

/** Whether the tooltip shows, with a delay to show it after, and hiding it at once. */
function useShown() {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (delay: number) => {
    clearTimeout(timer.current);
    if (delay === 0) {
      setShown(true);
    } else {
      timer.current = setTimeout(() => setShown(true), delay);
    }
  };
  const hide = () => {
    clearTimeout(timer.current);
    setShown((was) => {
      if (was) {
        lastHidden = Date.now();
      }
      return false;
    });
  };
  return { shown, show, hide };
}

interface BubbleProps {
  readonly tooltip: { readonly id: string; readonly content: string; readonly side: Side };
  readonly anchor: RefObject<HTMLElement | null>;
  hide(): void;
}

/** The tooltip itself, over everything, beside its control and inside the window. */
function Bubble({ tooltip, anchor, hide }: BubbleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number; side: Side }>();
  useLayoutEffect(() => {
    const control = anchor.current?.firstElementChild?.getBoundingClientRect();
    const own = ref.current?.getBoundingClientRect();
    if (control && own) {
      const viewport: Box = { width: window.innerWidth, height: window.innerHeight };
      setPlace(placeTooltip({ control, tooltip: own, viewport }, tooltip.side));
    }
  }, [anchor, tooltip.side]);
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => event.key === 'Escape' && hide();
    document.addEventListener('keydown', keyDown);
    return () => document.removeEventListener('keydown', keyDown);
  }, [hide]);
  const style = place ? { top: place.top, left: place.left } : { visibility: 'hidden' as const };
  return createPortal(
    <div
      ref={ref}
      id={tooltip.id}
      role="tooltip"
      className={`tooltip tooltip--${place?.side ?? tooltip.side}`}
      style={style}
    >
      {tooltip.content}
    </div>,
    document.body,
  );
}

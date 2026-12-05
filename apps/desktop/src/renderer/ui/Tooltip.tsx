// A styled tooltip for a control (WAI-ARIA tooltip pattern), in place of the native
// `title`, which is slow, unthemed and never shows on keyboard focus. It shows when the
// pointer rests on the control (after a short delay, none when moving from another
// tooltip) or when the control takes keyboard focus, but not when a closing menu or
// dialog hands focus back to it (return-focus.ts). It stays while the pointer is on
// it (WCAG 1.4.13), and hides when the pointer leaves both, focus moves, the control is
// pressed, or on Escape, which then does nothing else. It names nothing new: an
// icon-only control keeps its own accessible name, and when the tooltip says something
// more, its text describes the control from the start.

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

import { isReturningFocus } from './return-focus';
import { type Box, type Placement, placeTooltip, type Side } from './tooltip-place';

export type { Side };

/** How long the pointer rests before a tooltip shows. */
export const TOOLTIP_DELAY = 400;
/** A tooltip that shows this soon after another hid skips the delay. */
const SKIP_DELAY = 300;
/** How long the pointer may take to cross from the control to the tooltip. */
export const LEAVE_GRACE = 150;
let lastHidden = Number.NEGATIVE_INFINITY;

interface TriggerProps {
  readonly 'aria-label'?: string;
  readonly 'aria-describedby'?: string;
  readonly children?: unknown;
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
  const { shown, show, hide, hideSoon } = useShown();
  const describes = !namedBy(children.props, content);
  return (
    // The wrapper only hears its control's own events; the control is what is used.
    // biome-ignore lint/a11y/noStaticElementInteractions: it takes no input of its own
    <span
      ref={anchor}
      className="tooltip-anchor"
      onMouseEnter={() => show(Date.now() - lastHidden < SKIP_DELAY ? 0 : TOOLTIP_DELAY)}
      onMouseLeave={hideSoon}
      onFocus={(event) => focusVisible(event.target) && !isReturningFocus() && show(0)}
      onBlur={hide}
      onPointerDown={hide}
    >
      {describes ? describedBy(children, id) : children}
      {describes ? (
        <span id={id} hidden>
          {content}
        </span>
      ) : null}
      {shown ? <Bubble tooltip={{ content, side }} anchor={anchor} hide={hide} /> : null}
    </span>
  );
}

/** The control, described by the tooltip's text as well as by whatever it had. */
function describedBy(control: ReactElement<TriggerProps>, id: string): ReactElement {
  const own = control.props['aria-describedby'];
  return cloneElement(control, { 'aria-describedby': own ? `${own} ${id}` : id });
}

/** Whether the control is already named by what the tooltip says. */
function namedBy(props: TriggerProps, content: string): boolean {
  const name = props['aria-label'] ?? (typeof props.children === 'string' ? props.children : '');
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

/** Whether the tooltip shows; showing it after a delay, hiding it at once or after a grace. */
function useShown() {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later = (delay: number, next: () => void) => {
    clearTimeout(timer.current);
    if (delay === 0) {
      next();
    } else {
      timer.current = setTimeout(next, delay);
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
  return {
    shown,
    hide,
    show: (delay: number) => later(shown ? 0 : delay, () => setShown(true)),
    hideSoon: () => later(LEAVE_GRACE, hide),
  };
}

interface BubbleProps {
  readonly tooltip: { readonly content: string; readonly side: Side };
  readonly anchor: RefObject<HTMLElement | null>;
  hide(): void;
}

/** The tooltip itself, over everything, beside its control and inside the window. */
function Bubble({ tooltip, anchor, hide }: BubbleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Placement>();
  useLayoutEffect(() => {
    const control = anchor.current?.firstElementChild?.getBoundingClientRect();
    const own = ref.current?.getBoundingClientRect();
    if (control && own) {
      const viewport: Box = { width: window.innerWidth, height: window.innerHeight };
      setPlace(placeTooltip({ control, tooltip: own, viewport }, tooltip.side));
    }
  }, [anchor, tooltip.side]);
  useEscapeFirst(hide);
  const style = place ? { top: place.top, left: place.left } : { visibility: 'hidden' as const };
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className={`tooltip tooltip--${place?.side ?? tooltip.side}`}
      style={style}
    >
      {tooltip.content}
    </div>,
    document.body,
  );
}

/**
 * Escape while the tooltip shows hides it and nothing else: heard on the window before
 * anything below it (a dialog, a channel) sees the key.
 */
function useEscapeFirst(hide: () => void) {
  const latest = useRef(hide);
  latest.current = hide;
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        latest.current();
      }
    };
    window.addEventListener('keydown', keyDown, true);
    return () => window.removeEventListener('keydown', keyDown, true);
  }, []);
}

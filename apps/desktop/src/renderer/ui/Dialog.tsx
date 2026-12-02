// A modal dialog over the app (WAI-ARIA dialog pattern): focus moves into it, Tab and
// Shift+Tab stay inside it, Escape or a click outside closes it, and focus returns to
// where it was. Rendered as an open <dialog> (jsdom, which runs the component tests,
// has no showModal), positioned above a backdrop by styles/overlays.css. It fades and
// grows in; a sheet instead slides in from the window's end, the app still in view
// beside it; a page covers the window under the title bar, as the settings do. They
// appear at once when motion is reduced. Every dialog closes from the
// same × at its top end, with a tooltip, last in the tab order so it never takes the
// first focus; pickers that close on a choice leave it out.

import { type ReactNode, type RefObject, useEffect, useRef } from 'react';

import { useI18n } from '../i18n/context';
import { CloseIcon } from './icons';
import { onPointerOutside } from './outside';
import { Tooltip } from './Tooltip';

export interface DialogOptions {
  /** The dialog's accessible name. */
  readonly label: string;
  /** An alert dialog asks to confirm something that cannot be undone. */
  readonly alert?: boolean;
  /** A panel along the window's end, for settings to try while the app shows. */
  readonly sheet?: boolean;
  /** The whole window under the title bar, such as a server's settings. */
  readonly page?: boolean;
  readonly className?: string;
  /** A picker or a search, which closes on a choice, or a dialog with its own Close: no ×. */
  readonly bare?: boolean;
  /** Called on Escape and on a click outside; the owner unmounts the dialog. */
  close(): void;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select, [tabindex]:not([tabindex="-1"])';

export function Dialog({ options, children }: { options: DialogOptions; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(options.close);
  close.current = options.close;
  useInitialFocus(ref);
  // Nothing is outside a page but the title bar, which moves the window.
  useDialogKeys(ref, close, !options.page);
  const variant = dialogVariant(options);
  const className = ['dialog', variant && `dialog--${variant}`, options.className]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={variant ? `overlay overlay--${variant}` : 'overlay'}>
      <dialog
        ref={ref}
        open
        aria-modal="true"
        role={options.alert ? 'alertdialog' : undefined}
        aria-label={options.label}
        className={className}
      >
        {children}
        {options.bare ? null : <DialogClose close={options.close} />}
      </dialog>
    </div>
  );
}

function dialogVariant(options: DialogOptions): 'sheet' | 'page' | undefined {
  if (options.sheet) {
    return 'sheet';
  }
  return options.page ? 'page' : undefined;
}

/** The ×, at the dialog's top end. */
function DialogClose({ close }: { close(): void }) {
  const { t } = useI18n();
  const label = t('app.close');
  return (
    <Tooltip content={label}>
      <button
        type="button"
        className="icon-button dialog__close"
        aria-label={label}
        onClick={close}
      >
        <CloseIcon />
      </button>
    </Tooltip>
  );
}

/** Focuses `[data-autofocus]` or the first focusable element, and restores focus on close. */
function useInitialFocus(ref: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = ref.current;
    const first =
      node?.querySelector<HTMLElement>('[data-autofocus]') ??
      node?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    return () => {
      if (previous?.isConnected) {
        previous.focus();
      }
    };
  }, [ref]);
}

/** Open dialogs, in the order they opened. */
const openDialogs: HTMLElement[] = [];

/**
 * The dialog that answers keys and clicks outside: one opened inside another, such as a
 * confirmation, comes before it whatever order their effects ran in; else the newest.
 */
function topDialog(): HTMLElement | undefined {
  const innermost = openDialogs.filter(
    (dialog) => !openDialogs.some((other) => other !== dialog && dialog.contains(other)),
  );
  return innermost.at(-1);
}

/**
 * Escape, the focus trap, and a click outside. Keys are caught on the document, before
 * anything else sees them, so Escape closes the dialog wherever focus is, even if
 * nothing inside could take it. A dialog opened from another, such as a confirmation,
 * takes them over until it closes.
 */
function useDialogKeys(
  ref: RefObject<HTMLDialogElement | null>,
  close: RefObject<() => void>,
  outside: boolean,
) {
  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    openDialogs.push(node);
    const onTop = () => topDialog() === node;
    const keyDown = (event: KeyboardEvent) => {
      if (!onTop()) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if (event.key === 'Tab') {
        trapTab(event, node);
      }
    };
    document.addEventListener('keydown', keyDown, true);
    const stopOutside = outside
      ? onPointerOutside(node, () => onTop() && close.current())
      : () => undefined;
    return () => {
      openDialogs.splice(openDialogs.indexOf(node), 1);
      document.removeEventListener('keydown', keyDown, true);
      stopOutside();
    };
  }, [ref, close, outside]);
}

/** Keeps Tab inside `node`: from the last focusable element to the first, and back. */
export function trapTab(event: KeyboardEvent, node: HTMLElement): void {
  const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

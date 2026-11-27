// The window's own title bar (ADR 0011): the app draws a header where the system title
// bar was, and the native window buttons sit over it in the theme's colours. The
// renderer reports those colours; the main process checks them before applying them.

import type { ThemeChoice } from './settings';

/** Height of the app header and of the native window buttons drawn over it, in pixels. */
export const TITLE_BAR_HEIGHT = 32;

export interface WindowChrome {
  /** Behind the page, shown before it paints and while resizing. */
  readonly background: string;
  /** Behind the native window buttons. */
  readonly titleBar: string;
  /** The window buttons' symbols. */
  readonly symbol: string;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && HEX_COLOR.test(value);

/** `value` as window colours: exactly three `#rrggbb` colours, nothing else. */
export function isWindowChrome(value: unknown): value is WindowChrome {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value).sort();
  const { background, titleBar, symbol } = value as Record<string, unknown>;
  return (
    keys.join() === 'background,symbol,titleBar' &&
    isHexColor(background) &&
    isHexColor(titleBar) &&
    isHexColor(symbol)
  );
}

/**
 * Each theme's colours before the renderer reports them, so the window opens in the
 * right colours. They equal `--color-night`, `--color-titlebar` and
 * `--color-titlebar-symbol` in tokens.css, which a test checks.
 */
export const INITIAL_CHROME: Readonly<Record<ThemeChoice, WindowChrome>> = {
  dark: { background: '#120f19', titleBar: '#120f19', symbol: '#f2edfa' },
  light: { background: '#e3ddef', titleBar: '#e3ddef', symbol: '#1c1727' },
};

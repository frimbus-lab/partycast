// Applies the theme to the document, then reports its window colours, as the stylesheet
// resolves them, to the main process for the native window buttons (ADR 0011).

import { useEffect } from 'react';

import type { DesktopApi } from '../../shared/api';
import type { ThemeChoice } from '../../shared/settings';
import { isWindowChrome, type WindowChrome } from '../../shared/window-chrome';

/** The window colours in `style`, if the stylesheet defines them as `#rrggbb`. */
export function readChrome(
  style: Pick<CSSStyleDeclaration, 'getPropertyValue'>,
): WindowChrome | undefined {
  const value = (name: string) => style.getPropertyValue(name).trim().toLowerCase();
  const chrome = {
    background: value('--color-night'),
    titleBar: value('--color-titlebar'),
    symbol: value('--color-titlebar-symbol'),
  };
  return isWindowChrome(chrome) ? chrome : undefined;
}

export function useTheme(bridge: DesktopApi, theme: ThemeChoice): void {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const chrome = readChrome(getComputedStyle(root));
    if (chrome) {
      bridge.window.setChrome(chrome).catch((error: unknown) => {
        console.warn('Could not recolour the window', error);
      });
    }
  }, [bridge, theme]);
}

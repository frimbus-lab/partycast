// The main window's frame (ADR 0011): no system title bar. On Windows and Linux the
// native window buttons are drawn over the app's header in the theme's colours
// (`titleBarOverlay`), which keeps Snap Layouts and the platform's behaviour; on macOS
// the traffic lights sit inset in the header. The menu bar is hidden everywhere it would
// show, but its items keep their keyboard shortcuts.

import type { BrowserWindowConstructorOptions, MenuItemConstructorOptions } from 'electron';

import { TITLE_BAR_HEIGHT, type WindowChrome } from '../shared/window-chrome';

/** The traffic lights, centred in the header. */
const TRAFFIC_LIGHTS = { x: 14, y: (TITLE_BAR_HEIGHT - 14) / 2 };

/** The frame options of a window opened in `chrome`'s colours. */
export function frameOptions(
  platform: NodeJS.Platform,
  chrome: WindowChrome,
): BrowserWindowConstructorOptions {
  const common = { titleBarStyle: 'hidden', backgroundColor: chrome.background } as const;
  if (platform === 'darwin') {
    return { ...common, trafficLightPosition: TRAFFIC_LIGHTS };
  }
  return { ...common, titleBarOverlay: overlay(chrome), autoHideMenuBar: false };
}

/** The part of a window that takes new colours. */
export interface ChromeTarget {
  setBackgroundColor(color: string): void;
  setTitleBarOverlay(options: { color: string; symbolColor: string; height: number }): void;
}

/** Recolours an open window; macOS draws its own traffic lights. */
export function applyChrome(
  window: ChromeTarget,
  platform: NodeJS.Platform,
  chrome: WindowChrome,
): void {
  window.setBackgroundColor(chrome.background);
  if (platform !== 'darwin') {
    window.setTitleBarOverlay(overlay(chrome));
  }
}

function overlay(chrome: WindowChrome) {
  return { color: chrome.titleBar, symbolColor: chrome.symbol, height: TITLE_BAR_HEIGHT };
}

const separator = { type: 'separator' } as const;

/**
 * The application menu: hidden on Windows and Linux, the system menu bar on macOS. It
 * exists for its shortcuts: editing, zoom, full screen and the window, plus reloading
 * and the developer tools in development builds only.
 */
export function menuTemplate(
  platform: NodeJS.Platform,
  development: boolean,
): MenuItemConstructorOptions[] {
  const developer: MenuItemConstructorOptions[] = development
    ? [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, separator]
    : [];
  return [
    ...(platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...developer,
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        separator,
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
}

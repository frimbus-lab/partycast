import { describe, expect, it, vi } from 'vitest';

import { chromeOf, TITLE_BAR_HEIGHT } from '../shared/window-chrome';
import { BASE_THEMES } from './themes/builtins';
import { applyChrome, frameOptions, menuTemplate } from './window-chrome';

const chrome = chromeOf(BASE_THEMES.dark.colors);

describe('the window frame', () => {
  it.each(['win32', 'linux'] as const)('draws the native buttons over the header on %s', (os) => {
    expect(frameOptions(os, chrome)).toEqual({
      titleBarStyle: 'hidden',
      backgroundColor: chrome.background,
      titleBarOverlay: { color: chrome.titleBar, symbolColor: chrome.symbol, height: 32 },
      autoHideMenuBar: false,
    });
  });

  it('insets the traffic lights in the header on macOS', () => {
    const options = frameOptions('darwin', chrome);
    expect(options).toMatchObject({ titleBarStyle: 'hidden', backgroundColor: chrome.background });
    expect(options.titleBarOverlay).toBeUndefined();
    const lights = options.trafficLightPosition;
    expect(lights && lights.y * 2 + 14).toBe(TITLE_BAR_HEIGHT);
  });

  it('recolours the window, and the overlay where there is one', () => {
    const target = { setBackgroundColor: vi.fn(), setTitleBarOverlay: vi.fn() };
    applyChrome(target, 'linux', chromeOf(BASE_THEMES.light.colors));
    expect(target.setBackgroundColor).toHaveBeenCalledWith('#e3ddef');
    expect(target.setTitleBarOverlay).toHaveBeenCalledWith({
      color: '#e3ddef',
      symbolColor: '#1c1727',
      height: TITLE_BAR_HEIGHT,
    });
    const mac = { setBackgroundColor: vi.fn(), setTitleBarOverlay: vi.fn() };
    applyChrome(mac, 'darwin', chrome);
    expect(mac.setTitleBarOverlay).not.toHaveBeenCalled();
  });
});

describe('the application menu', () => {
  const roles = (template: ReturnType<typeof menuTemplate>) =>
    template.flatMap((item) => [
      item.role,
      ...(Array.isArray(item.submenu) ? item.submenu.map((sub) => sub.role) : []),
    ]);

  it('keeps the editing, zoom and window shortcuts, and reloads only in development', () => {
    const packaged = roles(menuTemplate('linux', false));
    expect(packaged).toEqual(
      expect.arrayContaining(['editMenu', 'zoomIn', 'togglefullscreen', 'windowMenu']),
    );
    expect(packaged).not.toContain('reload');
    expect(packaged).not.toContain('toggleDevTools');
    expect(packaged).not.toContain('appMenu');
    expect(roles(menuTemplate('win32', true))).toEqual(
      expect.arrayContaining(['reload', 'forceReload', 'toggleDevTools']),
    );
  });

  it('starts with the application menu on macOS', () => {
    expect(menuTemplate('darwin', false)[0]?.role).toBe('appMenu');
  });
});

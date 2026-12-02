// The window's own title bar and the settings stored by the main process (ADR 0011):
// the header is the drag region with its controls left out, the native window buttons
// are drawn over it in the theme's colours, the menu bar is hidden (macOS keeps the menu
// in the system's menu bar), and settings outlive a restart in an owner-only file.

import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { DEFAULT_APPEARANCE, DEFAULT_SETTINGS, SETTINGS_VERSION } from '../src/shared/settings';
import { removeProfile, temporaryProfile, withApp } from './support';

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

const appRegion = (page: Page, selector: string) =>
  page.locator(selector).evaluate((node) => getComputedStyle(node).getPropertyValue('app-region'));

/** The window's frame as the main process sees it. */
const frame = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    return { menuBar: window?.isMenuBarVisible(), zoom: window?.webContents.getZoomLevel() };
  });

const mac = process.platform === 'darwin';

test('drags the window by its header, whose controls stay clickable', async () => {
  await withApp(profile, async (page) => {
    const bar = page.getByRole('banner');
    await expect(bar).toContainText('PartyCast');
    expect(await appRegion(page, '.title-bar')).toBe('drag');
    expect(await appRegion(page, '.title-bar button')).toBe('no-drag');
    expect((await bar.boundingBox())?.y).toBe(0);
    await bar.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    // A dialog's backdrop covers the header too, and a click on it never drags.
    expect(await appRegion(page, '.overlay')).toBe('no-drag');
  });
});

test('keeps the menu’s shortcuts with the menu bar hidden', async () => {
  // A window of its own has a menu bar to hide on Windows and Linux only; macOS keeps
  // the menu in the system's menu bar, which the next test checks.
  test.skip(mac, 'macOS has no menu bar in the window');
  await withApp(profile, async (page, app) => {
    await expect(page.getByRole('banner')).toBeVisible();
    expect((await frame(app)).menuBar).toBe(false);
    // Accelerators reach a focused window; each poll presses again until one lands.
    const press = (keyCode: string) =>
      app.evaluate(({ BrowserWindow }, keyCode) => {
        const window = BrowserWindow.getAllWindows()[0];
        window?.focus();
        window?.webContents.focus();
        for (const type of ['keyDown', 'char', 'keyUp'] as const) {
          window?.webContents.sendInputEvent({ type, keyCode, modifiers: ['control'] });
        }
      }, keyCode);
    const zoomAfter = async (keyCode: string) => {
      await press(keyCode);
      return (await frame(app)).zoom;
    };
    await expect.poll(() => zoomAfter('-')).toBeLessThan(0);
    await expect.poll(() => zoomAfter('0')).toBe(0);
  });
});

test('keeps the app menu and its Cmd shortcuts in the macOS menu bar', async () => {
  // macOS sends a menu's shortcuts to it natively; a key event made up in the page never
  // reaches it there, so this checks the menu the system shows, and its shortcuts.
  test.skip(!mac, 'only macOS has a system menu bar');
  await withApp(profile, async (page, app) => {
    await expect(page.getByRole('banner')).toBeVisible();
    const menu = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.items.map((item) => ({
        role: item.role?.toLowerCase(),
        shortcuts: Object.fromEntries(
          (item.submenu?.items ?? []).map((entry) => [
            entry.role?.toLowerCase(),
            entry.accelerator,
          ]),
        ),
      })),
    );
    expect(menu?.[0]?.role).toBe('appmenu');
    const view = menu?.find((item) => 'zoomout' in item.shortcuts)?.shortcuts;
    expect(view).toMatchObject({
      resetzoom: 'CommandOrControl+0',
      zoomin: 'CommandOrControl+Plus',
      zoomout: 'CommandOrControl+-',
      togglefullscreen: expect.stringContaining('Command'),
    });
  });
});

test.describe('the native window buttons', () => {
  test.skip(mac, 'macOS draws its own traffic lights');

  test('sit over the end of the header, clear of its controls', async () => {
    await withApp(profile, async (page) => {
      const button = page.getByRole('banner').getByRole('button');
      await expect(button).toBeVisible();
      const area = await page.evaluate(() => {
        // Window Controls Overlay, which TypeScript's DOM types do not include yet.
        const { windowControlsOverlay: overlay } = navigator as Navigator & {
          windowControlsOverlay: { visible: boolean; getTitlebarAreaRect(): DOMRect };
        };
        const rect = overlay.getTitlebarAreaRect();
        return { visible: overlay.visible, end: rect.x + rect.width, height: rect.height };
      });
      expect(area.visible).toBe(true);
      expect(area.height).toBe(32);
      expect(area.end).toBeLessThan(await page.evaluate(() => window.innerWidth));
      const box = await button.boundingBox();
      expect((box?.x ?? Infinity) + (box?.width ?? 0)).toBeLessThanOrEqual(area.end);
    });
  });

  test('follow the theme, and refuse colours that are not #rrggbb', async () => {
    await withApp(profile, async (page, app) => {
      await expect(page.getByRole('banner')).toBeVisible();
      await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0];
        const calls: unknown[] = [];
        Object.assign(globalThis, { overlayCalls: calls });
        if (window) {
          const original = window.setTitleBarOverlay.bind(window);
          window.setTitleBarOverlay = (options) => {
            calls.push(options);
            original(options);
          };
        }
      });
      const appearance = { ...DEFAULT_APPEARANCE, theme: 'partycast-light' };
      await page.evaluate(
        (value) => window.partycast.settings.change({ appearance: value }),
        appearance,
      );
      await expect
        .poll(() => app.evaluate(() => (globalThis as { overlayCalls?: unknown[] }).overlayCalls))
        .toContainEqual({ color: '#e3ddef', symbolColor: '#1c1727', height: 32 });
      const chrome = { background: '#000000', titleBar: 'red', symbol: '#ffffff' };
      await expect(
        page.evaluate((value) => window.partycast.window.setChrome(value), chrome),
      ).rejects.toThrow();
    });
  });
});

test('keeps the settings across restarts, in an owner-only file', async () => {
  await withApp(profile, async (page) => {
    await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+Comma');
    await page.getByLabel('Default nickname').fill('Ana');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    await page.getByRole('tab', { name: 'Appearance' }).click();
    await page.getByText('PartyCast Light', { exact: true }).click();
    await page.getByRole('tab', { name: 'Language' }).click();
    await page.getByRole('combobox', { name: 'Language' }).selectOption('pt-BR');
    await expect(page.getByRole('tab', { name: 'Idioma' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  });
  const file = join(profile, 'settings.json');
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
    version: SETTINGS_VERSION,
    locale: 'pt-BR',
    appearance: { ...DEFAULT_APPEARANCE, theme: 'partycast-light' },
    profile: { ...DEFAULT_SETTINGS.profile, nickname: 'Ana' },
    devices: DEFAULT_SETTINGS.devices,
    voice: DEFAULT_SETTINGS.voice,
    updates: DEFAULT_SETTINGS.updates,
    window: DEFAULT_SETTINGS.window,
    layout: DEFAULT_SETTINGS.layout,
    notices: DEFAULT_SETTINGS.notices,
  });
  if (process.platform !== 'win32') {
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  }
  await withApp(profile, async (page) => {
    await expect(page.getByRole('heading', { name: 'Recebeu um convite?' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
    await page.getByRole('button', { name: 'Configurações de usuário' }).click();
    await expect(page.getByLabel('Apelido padrão')).toHaveValue('Ana');
  });
});

test('imports the language and theme earlier versions kept in local storage, once', async () => {
  await withApp(profile, (page) =>
    page.evaluate(() =>
      localStorage.setItem(
        'partycast.preferences',
        JSON.stringify({ locale: 'pt-BR', theme: 'light' }),
      ),
    ),
  );
  await withApp(profile, async (page) => {
    await expect(page.getByRole('heading', { name: 'Recebeu um convite?' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
    expect(await page.evaluate(() => localStorage.getItem('partycast.preferences'))).toBeNull();
  });
  const stored = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8'));
  expect(stored).toMatchObject({ locale: 'pt-BR', appearance: { theme: 'partycast-light' } });
});

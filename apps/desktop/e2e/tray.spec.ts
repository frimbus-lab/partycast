// Keeping PartyCast running when its window closes, like Discord (ADR 0014): the window
// hides and the tray brings it back; with the setting off, or no system tray to come back
// from, closing quits. The tray shows live media while the window is hidden (ADR 0008).

import {
  type ElectronApplication,
  _electron as electron,
  expect,
  type Page,
  test,
} from '@playwright/test';
import type { TrayAction, TrayItem } from '../src/main/tray/policy';
import { NO_MEDIA } from '../src/shared/updates';
import { MAIN, removeProfile, temporaryProfile } from './support';

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

interface TrayHandle {
  items(): readonly TrayItem[];
  tooltip(): string;
  live(): boolean;
  click(action: TrayAction): void;
}

/** Launches the app with the tray's host as the test says, ready on its first-run screen. */
async function launch(tray: 'available' | 'missing') {
  const app = await electron.launch({
    args: [MAIN, `--user-data-dir=${profile}`],
    env: { ...process.env, PARTYCAST_TEST_TRAY: tray },
  });
  const page = await app.firstWindow();
  await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
  return { app, page };
}

const closeWindow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());

const windowState = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    return window ? (window.isVisible() ? 'visible' : 'hidden') : 'gone';
  });

type TrayGlobal = { partycastTray?: TrayHandle };

/** The tray menu's labels, separators as `-`; `undefined` without a tray. */
const trayLabels = (app: ElectronApplication) =>
  app.evaluate(() =>
    (globalThis as TrayGlobal).partycastTray
      ?.items()
      .map((item) => (item.kind === 'action' ? item.label : '-')),
  );

const trayLive = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as TrayGlobal).partycastTray?.live());

const trayTooltip = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as TrayGlobal).partycastTray?.tooltip());

const trayClick = (app: ElectronApplication, action: TrayAction) =>
  app.evaluate(
    (_electron, action) => (globalThis as TrayGlobal).partycastTray?.click(action),
    action,
  );

const reportMedia = (page: Page, media: typeof NO_MEDIA) =>
  page.evaluate((value) => window.partycast.app.reportMedia(value), media);

test('closing the window keeps PartyCast in the tray, and Open brings it back', async () => {
  const { app } = await launch('available');
  try {
    await closeWindow(app);
    await expect.poll(() => windowState(app)).toBe('hidden');
    expect(await trayLabels(app)).toEqual([
      'Open PartyCast',
      '-',
      'Check for updates',
      '-',
      'Quit PartyCast',
    ]);
    await trayClick(app, 'open');
    await expect.poll(() => windowState(app)).toBe('visible');
  } finally {
    await app.close();
  }
});

test('shows live media in the tray, with Mute and Deafen while in voice', async () => {
  const { app, page } = await launch('available');
  try {
    expect(await trayLive(app)).toBe(false);
    await reportMedia(page, { ...NO_MEDIA, voice: true, microphone: true, screen: true });
    await expect.poll(() => trayLive(app)).toBe(true);
    expect(await trayTooltip(app)).toBe('PartyCast · Microphone on · Sharing your screen');
    const labels = await trayLabels(app);
    expect(labels).toContain('Mute');
    expect(labels).toContain('Deafen');
    await expect(
      page.evaluate(() => window.partycast.app.reportMedia({ voice: 'yes' } as never)),
    ).rejects.toThrow();
  } finally {
    await app.close();
  }
});

test('Quit in the tray quits', async () => {
  const { app } = await launch('available');
  const closed = app.waitForEvent('close');
  await trayClick(app, 'quit');
  await closed;
});

test('with the setting off, closing the window quits', async () => {
  const { app, page } = await launch('available');
  await page.evaluate(() => window.partycast.settings.change({ window: { closeToTray: false } }));
  const closed = app.waitForEvent('close');
  await closeWindow(app);
  await closed;
});

test('without a system tray to come back from, closing the window quits', async () => {
  const { app } = await launch('missing');
  expect(await trayLive(app)).toBeUndefined();
  const closed = app.waitForEvent('close');
  await closeWindow(app);
  await closed;
});

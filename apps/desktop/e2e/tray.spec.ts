// Keeping PartyCast running when its window closes, like Discord (ADR 0014): the window
// hides and the tray brings it back; with the setting off, or no system tray to come back
// from, closing quits. The tray shows live media while the window is hidden (ADR 0008).
// Hidden or minimised, the page still runs as if shown, and the display stays awake while
// a screen is shared or a stream watched (docs/architecture.md, media policy).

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

const visibility = (page: Page) => page.evaluate(() => document.visibilityState);

/**
 * Hidden in the tray, the page still counts as shown, so Chromium does not throttle its
 * timers (`backgroundThrottling: false`). Minimised or covered by a full-screen game is the
 * same path in Chromium, which Xvfb, without a window manager, cannot minimise to show.
 */
test('a window hidden in the tray keeps its page running as if it were shown', async () => {
  const { app, page } = await launch('available');
  try {
    await closeWindow(app);
    await expect.poll(() => windowState(app)).toBe('hidden');
    expect(await visibility(page)).toBe('visible');
  } finally {
    await app.close();
  }
});

type AwakeGlobal = { awake?: { started: number[]; stopped: number[] } };

/** Records each display-sleep blocker the main process starts and stops, still real. */
const recordAwake = (app: ElectronApplication) =>
  app.evaluate(({ powerSaveBlocker }) => {
    const awake = { started: [] as number[], stopped: [] as number[] };
    Object.assign(globalThis, { awake });
    const start = powerSaveBlocker.start.bind(powerSaveBlocker);
    const stop = powerSaveBlocker.stop.bind(powerSaveBlocker);
    powerSaveBlocker.start = (type) => {
      const id = start(type);
      awake.started.push(id);
      return id;
    };
    powerSaveBlocker.stop = (id) => {
      awake.stopped.push(id);
      return stop(id);
    };
  });

/** Whether a display-sleep blocker the main process started is still held. */
const held = (app: ElectronApplication) =>
  app.evaluate(({ powerSaveBlocker }) => {
    const { started = [], stopped = [] } = (globalThis as AwakeGlobal).awake ?? {};
    return started.filter((id) => !stopped.includes(id) && powerSaveBlocker.isStarted(id)).length;
  });

test('keeps the display awake while sharing or watching, until the page is gone', async () => {
  const { app, page } = await launch('available');
  try {
    await recordAwake(app);
    await reportMedia(page, { ...NO_MEDIA, voice: true, screen: true });
    await expect.poll(() => held(app)).toBe(1);
    await reportMedia(page, { ...NO_MEDIA, voice: true });
    await expect.poll(() => held(app)).toBe(0);
    await reportMedia(page, { ...NO_MEDIA, voice: true, watching: true });
    await expect.poll(() => held(app)).toBe(1);
    await page.reload();
    await expect.poll(() => held(app)).toBe(0);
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

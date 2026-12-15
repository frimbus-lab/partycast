// Screen sharing as the app starts it: the capture gate and the main process's picker
// (capture.ts, ADR 0008 and 0019), in the app's language and look, which stays open until
// the share is live (ADR 0036); and one application's sound from the capture helper
// (app-audio/, ADR 0027). Reports of how a share went and the application sound's IPC
// answer the main window alone. Covered by the e2e suite.

import { app, type BrowserWindow, session } from 'electron';

import type { Locale } from '../shared/locale';
import { platform, startAppAudio } from './app-audio/electron';
import { appAudioSupport } from './app-audio/support';
import type { Appearance } from './appearance-electron';
import type { ToMainWindow } from './bridge';
import { startScreenCapture } from './capture';
import { appAudioByMainWindow, settledByMainWindow } from './capture/main-window-only';
import { type ScreenPicker, START_TIMEOUT_MS } from './capture/picker';
import { shareQualityIn } from './capture/quality';
import type { SettingsStore } from './settings/store';

export interface SharingOptions {
  readonly locale: () => Locale;
  readonly settings: SettingsStore;
  readonly appearance: Appearance;
  readonly rendererOrigin: string;
  readonly rendererUrl: string;
  readonly mainWindow: () => BrowserWindow | undefined;
  readonly toMainWindow: ToMainWindow;
}

export function startSharing(options: SharingOptions) {
  const { locale, settings, appearance, mainWindow, toMainWindow } = options;
  const appAudio = startAppAudio(mainWindow, toMainWindow);
  const capture = startScreenCapture({
    session: session.defaultSession,
    trustedOrigin: options.rendererOrigin,
    pickerUrl: new URL('picker.html', options.rendererUrl).href,
    parent: mainWindow,
    look: () => {
      const chosen = settings.get().appearance;
      return { locale: locale(), theme: appearance.theme(chosen), appearance: chosen };
    },
    quality: shareQualityIn(settings),
    appAudio: {
      appAudio: (audioAllowed) => appAudioSupport(platform(), audioAllowed),
      appChoice: { arm: (choice) => appAudio.arm(choice), disarm: () => appAudio.disarm() },
    },
    abandoned: (reason) => toMainWindow('capture:onAbandoned', reason),
    ...startTimeout(),
  });
  const main = () => mainWindow()?.webContents;
  // What the window's IPC reaches: the picker, how a share went, an application's sound.
  const ipc = {
    capture: capture.picker,
    settled: settledByMainWindow(capture.picker, main),
    appAudio: appAudioByMainWindow(appAudio, main),
  };
  const follow = (window: BrowserWindow) => followMainWindow(window, capture.picker);
  return { ...capture, appAudio, ipc, followMainWindow: follow };
}

/**
 * A share the main window's page was starting cannot finish once that page crashes or
 * reloads, so its picker closes (ADR 0036); the window closing takes the modal picker with
 * it anyway, and cancels the pick.
 */
function followMainWindow(window: BrowserWindow, picker: Pick<ScreenPicker, 'cancel'>): void {
  window.webContents.on('render-process-gone', () => picker.cancel());
  window.webContents.on('did-navigate', () => picker.cancel());
  window.once('closed', () => picker.cancel());
}

/**
 * `PARTYCAST_SHARE_START_TIMEOUT_MS` shortens how long a share may take to start, so the
 * end-to-end tests can see the picker give up; packaged builds ignore it, and it can never
 * lengthen the wait.
 */
function startTimeout(): { startTimeoutMs?: number } {
  const asked = Number(process.env.PARTYCAST_SHARE_START_TIMEOUT_MS);
  if (app.isPackaged || !Number.isInteger(asked) || asked < 1_000 || asked > START_TIMEOUT_MS) {
    return {};
  }
  return { startTimeoutMs: asked };
}

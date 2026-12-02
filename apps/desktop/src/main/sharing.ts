// Screen sharing as the app starts it: the capture gate and the main process's picker
// (capture.ts, ADR 0008 and 0019), in the app's language and look, and one application's
// sound from the capture helper (app-audio/, ADR 0027), whose IPC answers the main window
// alone. Covered by the e2e suite.

import { type BrowserWindow, session, type WebContents } from 'electron';

import type { Locale } from '../shared/locale';
import { platform, startAppAudio } from './app-audio/electron';
import type { AppAudioService } from './app-audio/service';
import { appAudioSupport } from './app-audio/support';
import type { Appearance } from './appearance-electron';
import { startScreenCapture } from './capture';
import { shareQualityIn } from './capture/quality';
import type { SettingsStore } from './settings/store';

export interface SharingOptions {
  readonly locale: () => Locale;
  readonly settings: SettingsStore;
  readonly appearance: Appearance;
  readonly rendererOrigin: string;
  readonly rendererUrl: string;
  readonly mainWindow: () => BrowserWindow | undefined;
}

export function startSharing(options: SharingOptions) {
  const { locale, settings, appearance, mainWindow } = options;
  const appAudio = startAppAudio(mainWindow);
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
  });
  return { ...capture, appAudio, appAudioIpc: mainWindowOnly(appAudio, mainWindow) };
}

/** The application sound's IPC, answered for the main window alone, which hears its sound. */
function mainWindowOnly(appAudio: AppAudioService, mainWindow: () => BrowserWindow | undefined) {
  const own = (sender: WebContents) => sender === mainWindow()?.webContents;
  return {
    open: (sender: WebContents) =>
      own(sender) ? appAudio.open() : ({ ok: false, reason: 'notChosen' } as const),
    close: (sender: WebContents) => (own(sender) ? appAudio.close() : undefined),
  };
}

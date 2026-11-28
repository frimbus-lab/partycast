// The tray as pure functions (ADR 0014): what closing the main window does, what the tray
// icon and its tooltip say about live media while the window is hidden (ADR 0008), and
// its menu. `tray.ts` applies them to Electron.

import type { Locale } from '../../shared/locale';
import { checksForUpdates, type MediaActivity, type UpdateStatus } from '../../shared/updates';
import { trayWords } from './text';

export interface CloseContext {
  /** The app is quitting: from the tray, the menu, an update or the system. */
  readonly quitting: boolean;
  /** The person's "Keep PartyCast running when I close the window". */
  readonly closeToTray: boolean;
  /** Whether a tray icon can be shown at all (Linux needs a StatusNotifier host). */
  readonly trayAvailable: boolean;
}

/**
 * What closing the main window does: `close` it while the app quits anyway; `hide` it,
 * keeping the app in the tray; or `quit` the app, which leaves voice before the window
 * goes. Without a tray to bring it back from, it always quits: the app must never be
 * left running with no way to reach it.
 */
export function closeAction({ quitting, closeToTray, trayAvailable }: CloseContext) {
  if (quitting) {
    return 'close';
  }
  return closeToTray && trayAvailable ? 'hide' : 'quit';
}

/** The icon shows a red dot while the microphone, the screen or the camera is live. */
export function isLive(activity: MediaActivity): boolean {
  return activity.microphone || activity.screen || activity.camera;
}

/** The tooltip: the app's name, then each live medium, then a waiting update. */
export function trayTooltip(locale: Locale, activity: MediaActivity, update: UpdateStatus) {
  const words = trayWords[locale];
  const live = [
    activity.microphone ? words.microphoneLive : undefined,
    activity.screen ? words.screenLive : undefined,
    activity.camera ? words.cameraLive : undefined,
    update.phase === 'ready' ? words.restartToUpdate : undefined,
  ].filter((part) => part !== undefined);
  return [words.app, ...live].join(' · ');
}

export type TrayAction = 'open' | 'toggleMute' | 'toggleDeafen' | 'update' | 'quit';

/** One menu item, without Electron's types, so the menu is tested as data. */
export type TrayItem =
  | { readonly kind: 'separator' }
  | {
      readonly kind: 'action';
      readonly id: TrayAction;
      readonly label: string;
      readonly checked?: boolean;
      readonly enabled?: boolean;
    };

const separator: TrayItem = { kind: 'separator' };

/** Open, Mute and Deafen while in voice, the update item, and Quit. */
export function trayMenu(locale: Locale, activity: MediaActivity, update: UpdateStatus) {
  const words = trayWords[locale];
  const voice: TrayItem[] = activity.voice
    ? [
        { kind: 'action', id: 'toggleMute', label: words.mute, checked: activity.muted },
        { kind: 'action', id: 'toggleDeafen', label: words.deafen, checked: activity.deafened },
        separator,
      ]
    : [];
  return [
    { kind: 'action', id: 'open', label: words.open },
    separator,
    ...voice,
    updateItem(locale, update),
    separator,
    { kind: 'action', id: 'quit', label: words.quit },
  ] satisfies TrayItem[];
}

/** The update item does what comes next: restart, update, or check (`UpdateController.next`). */
function updateItem(locale: Locale, update: UpdateStatus): TrayItem {
  const busy = update.phase === 'checking' || update.phase === 'downloading';
  const enabled = checksForUpdates(update.mode) && !busy && update.phase !== 'installing';
  return { kind: 'action', id: 'update', label: updateLabel(locale, update), enabled };
}

function updateLabel(locale: Locale, { phase, percent, latest }: UpdateStatus): string {
  const words = trayWords[locale];
  switch (phase) {
    case 'ready':
      return words.restartToUpdate;
    case 'available':
      return latest === null ? words.checkForUpdates : words.updateTo(latest);
    case 'downloading':
      return words.downloading(percent ?? 0);
    case 'checking':
      return words.checking;
    default:
      return words.checkForUpdates;
  }
}

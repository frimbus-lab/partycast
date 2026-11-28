// Starts the tray (ADR 0014), where the desktop can show one: its menu acts on the main
// window, voice and the updater, and it redraws with live media, the update and the
// language. Covered by the e2e suite.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { app } from 'electron';

import type { Locale } from '../../shared/locale';
import type { TrayCommand } from '../../shared/updates';
import type { MediaActivityStore } from '../activity';
import { appIconPath } from '../main-window';
import type { UpdateController } from '../updates/controller';
import { trayHostAvailable } from './host';
import type { TrayAction } from './policy';
import { AppTray } from './tray';

export interface TraySetup {
  readonly locale: () => Locale;
  readonly activity: MediaActivityStore;
  readonly updates: UpdateController;
  /** The person's "Update automatically". */
  readonly automatic: () => boolean;
  /** Shows the main window. */
  readonly show: () => void;
  /** Passes Mute or Deafen to the main window. */
  readonly send: (command: TrayCommand) => void;
}

/**
 * The tray icon, or `undefined` where no tray would be seen or it could not be made;
 * without one, closing the window quits.
 */
export async function startTray(setup: TraySetup): Promise<AppTray | undefined> {
  if (!(await trayPossible())) {
    return undefined;
  }
  try {
    return createTray(setup);
  } catch (error) {
    console.error('Could not show the tray icon; closing the window will quit', error);
    return undefined;
  }
}

function createTray(setup: TraySetup): AppTray {
  const { locale, activity, updates } = setup;
  const tray = new AppTray({
    iconPath: appIconPath(),
    locale,
    activity: activity.get,
    update: updates.status,
    act: (action) => act(action, setup),
    exposeForTests: !app.isPackaged,
  });
  activity.subscribe(() => tray.refresh());
  updates.subscribe(() => tray.refresh());
  return tray;
}

function act(action: TrayAction, { show, send, updates, automatic }: TraySetup): void {
  if (action === 'open') {
    show();
  } else if (action === 'toggleMute' || action === 'toggleDeafen') {
    send(action);
  } else if (action === 'update') {
    // As the settings would: restart, update to what was found, or check.
    updates.next(automatic()).catch((error: unknown) => console.error('Could not update', error));
  } else {
    app.quit();
  }
}

let host: Promise<boolean> | undefined;

/**
 * Whether a tray icon would be seen; asked once. The e2e suite may say with
 * `PARTYCAST_TEST_TRAY` (`available` or `missing`), in unpackaged builds only.
 */
export function trayPossible(): Promise<boolean> {
  const test = app.isPackaged ? undefined : process.env.PARTYCAST_TEST_TRAY;
  if (test === 'available' || test === 'missing') {
    return Promise.resolve(test === 'available');
  }
  const run = promisify(execFile);
  host ??= trayHostAvailable(process.platform, async (program, args) => {
    return (await run(program, [...args], { timeout: 2_000 })).stdout;
  });
  return host;
}

// The bridge's updates port and the app port's tray and quit hooks, as test doubles: the
// status a test sets, tray commands it sends, and quitting it starts.

import { vi } from 'vitest';

import type { DesktopApi } from '../../shared/api';
import type { TrayCommand, UpdateStatus } from '../../shared/updates';
import { fakeEvent } from './bridge-spies';

type UpdatesPort = DesktopApi['updates'];
type App = DesktopApi['app'];

export const TEST_STATUS: UpdateStatus = {
  version: '1.4.0',
  channel: 'stable',
  mode: 'automatic',
  phase: 'upToDate',
  latest: null,
  checkedAt: Date.UTC(2026, 10, 27, 12, 30),
  percent: null,
  problem: null,
};

export function fakeUpdates() {
  let status = TEST_STATUS;
  const changes = fakeEvent<(status: UpdateStatus) => void>();
  return {
    port: {
      status: vi.fn<UpdatesPort['status']>(() => Promise.resolve(status)),
      check: vi.fn<UpdatesPort['check']>(() => Promise.resolve(status)),
      update: vi.fn<UpdatesPort['update']>(() => Promise.resolve()),
      openReleaseNotes: vi.fn<UpdatesPort['openReleaseNotes']>(() => Promise.resolve()),
      onChange: changes.on,
    },
    /** Reports a new status to the `onChange` listeners, as the main process does. */
    change: (next: UpdateStatus) => {
      status = next;
      changes.emit(status);
    },
  };
}

/** The app port's live media report, tray commands and quitting. */
export function fakeBackground() {
  const tray = fakeEvent<(command: TrayCommand) => void>();
  const quit = fakeEvent<() => Promise<void>>();
  return {
    port: {
      reportMedia: vi.fn<App['reportMedia']>(() => Promise.resolve()),
      onTrayCommand: tray.on,
      onBeforeQuit: quit.on,
      testHooks: vi.fn<App['testHooks']>(() => Promise.resolve(false)),
    },
    sendTrayCommand: tray.emit,
    beforeQuit: () => Promise.allSettled([...quit.listeners].map((listener) => listener())),
  };
}

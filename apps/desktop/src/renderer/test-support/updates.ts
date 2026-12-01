// The bridge's updates port and the app port's tray and quit hooks, as test doubles: the
// status a test sets, tray commands it sends, and quitting it starts.

import { vi } from 'vitest';

import type { DesktopApi } from '../../shared/api';
import type { TrayCommand, UpdateStatus } from '../../shared/updates';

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
  const listeners = new Set<(status: UpdateStatus) => void>();
  return {
    port: {
      status: vi.fn<UpdatesPort['status']>(() => Promise.resolve(status)),
      check: vi.fn<UpdatesPort['check']>(() => Promise.resolve(status)),
      update: vi.fn<UpdatesPort['update']>(() => Promise.resolve()),
      openReleaseNotes: vi.fn<UpdatesPort['openReleaseNotes']>(() => Promise.resolve()),
      onChange: vi.fn<UpdatesPort['onChange']>((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
    },
    /** Reports a new status to the `onChange` listeners, as the main process does. */
    change: (next: UpdateStatus) => {
      status = next;
      for (const listener of listeners) {
        listener(status);
      }
    },
  };
}

/** The app port's live media report, tray commands and quitting. */
export function fakeBackground() {
  const tray = new Set<(command: TrayCommand) => void>();
  const quit = new Set<() => Promise<void>>();
  return {
    port: {
      reportMedia: vi.fn<App['reportMedia']>(() => Promise.resolve()),
      onTrayCommand: vi.fn<App['onTrayCommand']>((listener) => {
        tray.add(listener);
        return () => tray.delete(listener);
      }),
      onBeforeQuit: vi.fn<App['onBeforeQuit']>((listener) => {
        quit.add(listener);
        return () => quit.delete(listener);
      }),
      testHooks: vi.fn<App['testHooks']>(() => Promise.resolve(false)),
    },
    sendTrayCommand: (command: TrayCommand) => {
      for (const listener of tray) {
        listener(command);
      }
    },
    beforeQuit: () => Promise.allSettled([...quit].map((listener) => listener())),
  };
}

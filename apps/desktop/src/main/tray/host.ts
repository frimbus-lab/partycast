// Whether this desktop can show a tray icon (ADR 0014). Windows and macOS always can.
// Linux shows one only through a StatusNotifier host (KDE, most panels, GNOME with the
// AppIndicator extension, which Ubuntu ships); without one the icon is invisible, so
// closing the window must quit rather than hide the app where nobody can reach it.

/** Asks the session bus whether anyone owns the StatusNotifier watcher's name. */
export const STATUS_NOTIFIER_QUERY: readonly string[] = [
  '--session',
  '--dest=org.freedesktop.DBus',
  '--type=method_call',
  '--print-reply',
  '/org/freedesktop/DBus',
  'org.freedesktop.DBus.NameHasOwner',
  'string:org.kde.StatusNotifierWatcher',
];

/** `dbus-send --print-reply`'s answer to `NameHasOwner`: `   boolean true`. */
export function hasOwner(reply: string): boolean {
  return /^\s*boolean\s+true\s*$/m.test(reply);
}

/** Runs a program and resolves with what it printed; rejects if it fails or is missing. */
export type RunProgram = (program: string, args: readonly string[]) => Promise<string>;

/** Whether a tray icon would be seen; on Linux, false whenever the bus cannot say. */
export async function trayHostAvailable(
  platform: NodeJS.Platform,
  run: RunProgram,
): Promise<boolean> {
  if (platform !== 'linux') {
    return true;
  }
  try {
    return hasOwner(await run('dbus-send', STATUS_NOTIFIER_QUERY));
  } catch (error) {
    console.warn('Could not ask for a system tray; closing the window will quit', error);
    return false;
  }
}

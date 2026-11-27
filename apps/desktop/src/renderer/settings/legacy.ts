// Before settings moved to the main process (ADR 0011), the renderer kept the language
// and theme in local storage. This hands them over once, then removes them; the main
// process imports them only into a profile with nothing stored yet.

import type { SettingsClient } from './settings-client';

export const LEGACY_PREFERENCES_KEY = 'partycast.preferences';

/** The part of `Storage` the import uses; `window.localStorage` in the app. */
export type LegacyStorage = Pick<Storage, 'getItem' | 'removeItem'>;

export async function importLegacyPreferences(
  storage: LegacyStorage | undefined,
  settings: Pick<SettingsClient, 'importLegacy'>,
): Promise<void> {
  const saved = guarded(() => storage?.getItem(LEGACY_PREFERENCES_KEY)) ?? null;
  if (saved === null) {
    return;
  }
  await settings.importLegacy(guarded(() => JSON.parse(saved) as unknown) ?? null);
  guarded(() => storage?.removeItem(LEGACY_PREFERENCES_KEY));
}

/** Storage may be unavailable and its contents anything; neither stops the app. */
function guarded<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

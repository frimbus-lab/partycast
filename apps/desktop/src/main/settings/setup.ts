// Opens this device's settings: `settings.json` in the profile, a private file written
// atomically, with `settings.json.bak` keeping the last file the store had to replace.

import { copyFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { readOptionalFile, writePrivateFile } from '../private-file';
import { type SettingsStorage, SettingsStore } from './store';

export const SETTINGS_FILE = 'settings.json';

export function settingsFile(profile: string): SettingsStorage {
  const file = join(profile, SETTINGS_FILE);
  const backup = `${file}.bak`;
  return {
    read: () => readOptionalFile(file),
    write: (text) => writePrivateFile(file, text),
    backUp: async () => {
      // A fresh copy is owner-only like the original; never reuse an old one's mode. It
      // replaces the last backup only once whole, so a copy that fails keeps that one.
      const copy = `${backup}.tmp`;
      await rm(copy, { force: true });
      await copyFile(file, copy);
      await rename(copy, backup);
    },
  };
}

export function openSettings(profile: string): Promise<SettingsStore> {
  return SettingsStore.load(settingsFile(profile));
}

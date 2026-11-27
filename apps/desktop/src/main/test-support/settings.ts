// fast-check arbitraries for this device's settings, and a settings storage in memory.

import { fc } from '@fast-check/vitest';
import { vi } from 'vitest';

import { LOCALES } from '../../shared/locale';
import { checkNickname } from '../../shared/nickname';
import { type Settings, THEME_CHOICES } from '../../shared/settings';
import type { SettingsStorage } from '../settings/store';

/** A nickname as joining sends it, or empty. */
export const storedNickname = fc.oneof(
  fc.constant(''),
  fc
    .string({ minLength: 1, maxLength: 32, unit: 'grapheme' })
    .map(checkNickname)
    .filter((check) => check.ok)
    .map((check) => (check.ok ? check.nickname : '')),
);

export const settings: fc.Arbitrary<Settings> = fc.record({
  locale: fc.constantFrom('system' as const, ...LOCALES),
  theme: fc.constantFrom(...THEME_CHOICES),
  profile: fc.record({ nickname: storedNickname }),
});

/** A settings storage in memory, recording writes and backups. */
export function memoryStorage(text?: string) {
  const state: { text: string | undefined; backups: (string | undefined)[] } = {
    text,
    backups: [],
  };
  const storage = {
    read: vi.fn<SettingsStorage['read']>(() => Promise.resolve(state.text)),
    write: vi.fn<SettingsStorage['write']>((next) => {
      state.text = next;
      return Promise.resolve();
    }),
    backUp: vi.fn<SettingsStorage['backUp']>(() => {
      state.backups.push(state.text);
      return Promise.resolve();
    }),
  };
  return { state, storage };
}

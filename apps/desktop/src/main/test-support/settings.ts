// fast-check arbitraries for this device's settings, and a settings storage in memory.

import { fc } from '@fast-check/vitest';
import { vi } from 'vitest';

import { LOCALES } from '../../shared/locale';
import { checkNickname } from '../../shared/nickname';
import { type AppearanceSettings, type Settings, TEXT_SIZES } from '../../shared/settings';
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

const themeId = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,47}$/);
const fontChoice = fc.oneof(
  fc.constantFrom('theme' as const, 'system' as const),
  fc.stringMatching(/^[0-9a-f]{64}$/).map((id) => `custom:${id}` as const),
);

export const appearance: fc.Arbitrary<AppearanceSettings> = fc.record({
  theme: themeId,
  followSystem: fc.boolean(),
  darkTheme: themeId,
  lightTheme: themeId,
  accent: fc.option(fc.stringMatching(/^#[0-9a-f]{6}$/), { nil: null }),
  uiFont: fontChoice,
  codeFont: fontChoice,
  textSize: fc.constantFrom(...TEXT_SIZES),
  density: fc.constantFrom('theme' as const, 'cozy' as const, 'compact' as const),
  reduceMotion: fc.constantFrom('system' as const, 'always' as const),
});

const device = fc.option(
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 64 }),
    label: fc.string({ maxLength: 40 }).filter((label) => !/[\p{Cc}\p{Cf}]/u.test(label)),
  }),
  { nil: null },
);

export const settings: fc.Arbitrary<Settings> = fc.record({
  locale: fc.constantFrom('system' as const, ...LOCALES),
  appearance,
  profile: fc.record({ nickname: storedNickname }),
  devices: fc.record({ microphone: device, speaker: device, camera: device }),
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

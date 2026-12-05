// fast-check arbitraries for this device's settings, and a settings storage in memory.

import { fc } from '@fast-check/vitest';
import { vi } from 'vitest';

import { SHARE_QUALITIES } from '../../shared/capture';
import { LOCALES } from '../../shared/locale';
import { checkNickname } from '../../shared/nickname';
import {
  type AppearanceSettings,
  INPUT_MODES,
  MAX_RELEASE_DELAY,
  MAX_VOLUME,
  PROFILE_FIELDS,
  type ServerProfile,
  type Settings,
  TEXT_SIZES,
  type VoiceSettings,
} from '../../shared/settings';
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

export const voice: fc.Arbitrary<VoiceSettings> = fc.record({
  inputMode: fc.constantFrom(...INPUT_MODES),
  pushToTalkKey: fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,31}$/),
  releaseDelay: fc.integer({ min: 0, max: MAX_RELEASE_DELAY }),
  volumes: fc.dictionary(
    fc
      .tuple(fc.stringMatching(/^[a-z2-7]{1,32}$/), fc.integer({ min: 1, max: 2 ** 53 - 1 }))
      .map(([body, id]) => `pc1-${body}/${id}`),
    fc.integer({ min: 0, max: MAX_VOLUME }),
    { maxKeys: 8 },
  ),
  shareQuality: fc.constantFrom(...SHARE_QUALITIES),
  sounds: fc.boolean(),
  soundVolume: fc.integer({ min: 0, max: 100 }),
  cameraBlur: fc.boolean(),
});

const sentProfile = fc.record(
  {
    nickname: storedNickname,
    picture: fc.option(fc.stringMatching(/^[0-9a-f]{64}$/), { nil: null }),
  },
  { requiredKeys: [] },
);

const serverProfile: fc.Arbitrary<ServerProfile> = fc.record({
  custom: fc.subarray([...PROFILE_FIELDS]),
  sent: sentProfile,
});

const origin = fc.constantFrom(
  'https://amigos.example',
  'https://b.example:8443',
  'http://localhost:8480',
);

export const settings: fc.Arbitrary<Settings> = fc.record({
  locale: fc.constantFrom('system' as const, ...LOCALES),
  appearance,
  profile: fc.record({
    nickname: storedNickname,
    picture: fc.option(fc.stringMatching(/^[0-9a-f]{64}$/), { nil: null }),
    servers: fc.dictionary(origin, serverProfile, { maxKeys: 3 }),
    unconfirmed: fc.subarray([...PROFILE_FIELDS]),
  }),
  devices: fc.record({ microphone: device, speaker: device, camera: device }),
  voice,
  updates: fc.record({ automatic: fc.boolean() }),
  window: fc.record({ closeToTray: fc.boolean() }),
  layout: fc.record({ membersHidden: fc.uniqueArray(origin, { maxLength: 3 }) }),
  notices: fc.record({ identityDismissed: fc.boolean() }),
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

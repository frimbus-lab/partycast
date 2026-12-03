import { fc, test } from '@fast-check/vitest';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings';
import { SettingsStore } from '../settings/store';
import { memoryStorage, settings } from '../test-support/settings';
import type { Bundle } from './bundle';
import { applyShared, exportSettings, importSettings, shareProfile } from './share';

const ORIGIN = 'https://a.example';
const FINGERPRINT = 'pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe('exportSettings', () => {
  test.prop([settings])('leaves out what belongs to this computer', (value) => {
    const shared = exportSettings(value);
    expect(Object.keys(shared).sort()).toEqual(
      ['appearance', 'layout', 'locale', 'notices', 'updates', 'voice'].sort(),
    );
    const { uiFont, codeFont } = shared.appearance as Settings['appearance'];
    expect([uiFont, codeFont].some((font) => font.startsWith('custom:'))).toBe(false);
  });

  test.prop([settings])('imports back as the same settings, fonts aside', (value) => {
    const imported = importSettings(JSON.parse(JSON.stringify(exportSettings(value))));
    expect(imported.locale).toEqual(value.locale);
    expect(imported.voice).toEqual(value.voice);
  });
});

describe('importSettings', () => {
  it('keeps the parts that are valid and leaves out the others', () => {
    const imported = importSettings({
      locale: 'pt-BR',
      voice: { inputMode: 'shouting' },
      window: { closeToTray: false },
      devices: DEFAULT_SETTINGS.devices,
      profile: DEFAULT_SETTINGS.profile,
    });
    expect(imported).toEqual({ locale: 'pt-BR' });
  });

  it('replaces an imported font by the theme’s', () => {
    const appearance = { ...DEFAULT_SETTINGS.appearance, uiFont: 'custom:abc' };
    expect(importSettings({ appearance }).appearance?.uiFont).toBe('theme');
  });

  it('ignores inherited names', () => {
    expect(importSettings(JSON.parse('{"__proto__": {"locale": "en"}}'))).toEqual({});
  });
});

describe('shareProfile', () => {
  it('shares the nickname, custom fields by fingerprint and a picture that fits', async () => {
    const profile = {
      ...DEFAULT_SETTINGS.profile,
      nickname: 'Ana',
      picture: 'f'.repeat(64),
      servers: {
        [ORIGIN]: { custom: ['nickname' as const], sent: {} },
        'https://gone.example': { custom: ['picture' as const], sent: {} },
      },
    };
    const store = { get: () => ({ ...DEFAULT_SETTINGS, profile }) };
    const entry = { origin: ORIGIN, fingerprint: FINGERPRINT, key: '', name: 'A', addedAt: 0 };
    const picture = vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3])));
    const shared = await shareProfile({ settings: store, servers: [entry], picture });
    expect(shared.profile).toEqual({ nickname: 'Ana', custom: { [FINGERPRINT]: ['nickname'] } });
    expect(shared.picture).toEqual(new Uint8Array([1, 2, 3]));
    expect(picture).toHaveBeenCalledWith('f'.repeat(64));
  });

  it('shares no nickname and no picture when there are none', async () => {
    const store = { get: () => DEFAULT_SETTINGS };
    const shared = await shareProfile({ settings: store, servers: [], picture: vi.fn() });
    expect(shared).toEqual({
      profile: { nickname: null, custom: {} },
      settings: exportSettings(DEFAULT_SETTINGS),
    });
  });
});

describe('applyShared', () => {
  const bundle = (parts: Partial<Bundle>): Bundle =>
    ({
      servers: [{ origin: ORIGIN, fingerprint: FINGERPRINT, key: '', name: 'A' }],
      profile: { nickname: 'Ana', custom: { [FINGERPRINT]: ['picture'] } },
      settings: { locale: 'pt-BR' },
      ...parts,
    }) as Bundle;

  it('applies the settings, the nickname, the picture and the servers’ own fields', async () => {
    const store = await SettingsStore.load(memoryStorage().storage);
    const profile = { setNickname: vi.fn(), setPicture: vi.fn() };
    const picture = new Uint8Array([7]);
    await applyShared({ settings: store, profile }, bundle({}), picture);
    expect(store.get().locale).toBe('pt-BR');
    expect(profile.setNickname).toHaveBeenCalledWith('Ana');
    expect(profile.setPicture).toHaveBeenCalledWith(picture);
    expect(store.get().profile.servers[ORIGIN]).toEqual({ custom: ['picture'], sent: {} });
  });

  it('goes on past a part it cannot apply, naming only the part', async () => {
    const store = await SettingsStore.load(memoryStorage().storage);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const profile = {
      setNickname: vi.fn(() => Promise.reject(new TypeError('A nickname breaks the rules'))),
      setPicture: vi.fn(),
    };
    await applyShared({ settings: store, profile }, bundle({}), undefined);
    expect(store.get().locale).toBe('pt-BR');
    expect(profile.setPicture).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('Could not apply the linked nickname (TypeError)');
    warn.mockRestore();
  });

  test.prop([fc.dictionary(fc.string(), fc.jsonValue())])(
    'never throws on settings it cannot read',
    async (shared) => {
      const store = await SettingsStore.load(memoryStorage().storage);
      const profile = { setNickname: vi.fn(), setPicture: vi.fn() };
      await applyShared({ settings: store, profile }, bundle({ settings: shared }), undefined);
    },
  );
});

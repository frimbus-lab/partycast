import { fc, test } from '@fast-check/vitest';
import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  DEFAULT_VOICE,
  SETTINGS_VERSION,
} from '../../shared/settings';

const LIGHT = { ...DEFAULT_APPEARANCE, theme: 'partycast-light' };

import { memoryStorage, settings } from '../test-support/settings';
import { readDocument, serializeDocument } from './document';
import { SettingsStore } from './store';

const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);

describe('SettingsStore', () => {
  it('starts from the defaults without writing anything', async () => {
    const { storage } = memoryStorage();
    const store = await SettingsStore.load(storage);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('stores each change in order before telling subscribers', async () => {
    const { state, storage } = memoryStorage();
    const store = await SettingsStore.load(storage);
    const seen = vi.fn();
    store.subscribe(seen);
    const first = store.change({ appearance: LIGHT });
    const second = store.change({ profile: { ...DEFAULT_SETTINGS.profile, nickname: 'Ana' } });
    await Promise.all([first, second]);
    const expected = {
      ...DEFAULT_SETTINGS,
      appearance: LIGHT,
      profile: { ...DEFAULT_SETTINGS.profile, nickname: 'Ana' },
    };
    expect(store.get()).toEqual(expected);
    expect(readDocument(state.text).settings).toEqual(expected);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(seen).toHaveBeenLastCalledWith(expected);
    expect((await SettingsStore.load(storage)).get()).toEqual(expected);
  });

  it.each([
    ['nothing', undefined],
    ['a string', 'light'],
    ['an unknown setting', { volume: 3 }],
    ['a theme by its old name', { theme: 'light' }],
    ['an appearance missing a field', { appearance: { theme: 'nord' } }],
    ['an accent that is not #rrggbb', { appearance: { ...DEFAULT_APPEARANCE, accent: 'red' } }],
    ['a text size off the scale', { appearance: { ...DEFAULT_APPEARANCE, textSize: 101 } }],
    ['a font by name', { appearance: { ...DEFAULT_APPEARANCE, uiFont: 'Comic Sans' } }],
    ['a device without its kinds', { devices: { microphone: null } }],
    [
      'a device with an empty id',
      { devices: { microphone: { id: '', label: 'x' }, speaker: null, camera: null } },
    ],
    [
      'a device label with control characters',
      { devices: { microphone: { id: 'a', label: 'x\u0007' }, speaker: null, camera: null } },
    ],
    ['an explicit undefined', { locale: undefined }],
    ['an unnormalized nickname', { profile: { ...DEFAULT_SETTINGS.profile, nickname: ' Ana' } }],
    ['a nickname too long', { profile: { ...DEFAULT_SETTINGS.profile, nickname: 'a'.repeat(33) } }],
    ['a profile with extra fields', { profile: { ...DEFAULT_SETTINGS.profile, picture: 'x' } }],
    ['Enter as the push-to-talk key', { voice: { ...DEFAULT_VOICE, pushToTalkKey: 'Enter' } }],
    ['Tab as the push-to-talk key', { voice: { ...DEFAULT_VOICE, pushToTalkKey: 'Tab' } }],
  ])('rejects %s as a change, writing nothing', async (_, change) => {
    const { storage } = memoryStorage();
    const store = await SettingsStore.load(storage);
    await expect(store.change(change)).rejects.toThrow(TypeError);
    expect(storage.write).not.toHaveBeenCalled();
  });

  test.prop([settings])(
    'accepts any valid settings as a change, but the picture',
    async (value) => {
      const store = await SettingsStore.load(memoryStorage().storage);
      const kept = { ...value.profile, picture: DEFAULT_SETTINGS.profile.picture };
      expect(await store.change(value)).toEqual({ ...value, profile: kept });
    },
  );

  it('writes nothing, and tells no one, when a change changes nothing', async () => {
    const { storage } = memoryStorage();
    const store = await SettingsStore.load(storage);
    const seen = vi.fn();
    store.subscribe(seen);
    await store.change({ locale: 'en' });
    await store.change({ locale: 'en' });
    await store.change({ ...DEFAULT_SETTINGS, locale: 'en' });
    expect(storage.write).toHaveBeenCalledTimes(1);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('keeps the settings when a write fails, and goes on', async () => {
    const { storage } = memoryStorage();
    const store = await SettingsStore.load(storage);
    storage.write.mockRejectedValueOnce(new Error('disk full'));
    await expect(store.change({ appearance: LIGHT })).rejects.toThrow('disk full');
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    await store.change({ locale: 'en' });
    expect(store.get().locale).toBe('en');
  });

  it('keeps a copy of a corrupt file, and replaces it with the defaults', async () => {
    quiet();
    const { state, storage } = memoryStorage('{"version": 1, "theme": "li');
    const store = await SettingsStore.load(storage);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(state.backups).toEqual(['{"version": 1, "theme": "li']);
    expect(state.text).toBe(serializeDocument(DEFAULT_SETTINGS));
  });

  it('never rewrites a file from a newer version, keeping changes for the session', async () => {
    const warn = quiet();
    const newer = JSON.stringify({ version: SETTINGS_VERSION + 1, future: true });
    const { state, storage } = memoryStorage(newer);
    const store = await SettingsStore.load(storage);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(await store.change({ locale: 'pt-BR' })).toMatchObject({ locale: 'pt-BR' });
    expect(await store.importLegacy({ theme: 'light' })).toMatchObject({ locale: 'pt-BR' });
    expect(state.text).toBe(newer);
    expect(state.backups).toEqual([]);
    expect(storage.write).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/newer version/));
  });

  it('keeps a copy of a file it repairs', async () => {
    quiet();
    const original = JSON.stringify({
      version: SETTINGS_VERSION,
      appearance: { ...LIGHT, textSize: 3 },
      locale: 1,
    });
    const { state, storage } = memoryStorage(original);
    const store = await SettingsStore.load(storage);
    expect(store.get()).toEqual({ ...DEFAULT_SETTINGS, appearance: LIGHT });
    expect(state.backups).toEqual([original]);
    expect(readDocument(state.text).state).toBe('current');
  });

  it('starts even when the file cannot be read or rewritten', async () => {
    const warn = quiet();
    const unreadable = memoryStorage();
    unreadable.storage.read.mockRejectedValueOnce(new Error('EACCES'));
    expect((await SettingsStore.load(unreadable.storage)).get()).toEqual(DEFAULT_SETTINGS);
    const readOnly = memoryStorage('garbage');
    readOnly.storage.write.mockRejectedValueOnce(new Error('EROFS'));
    expect((await SettingsStore.load(readOnly.storage)).get()).toEqual(DEFAULT_SETTINGS);
    expect(warn).toHaveBeenCalledWith('Could not rewrite the settings file', expect.any(Error));
  });

  describe('importing the preferences from local storage', () => {
    it('imports them into a new profile, once', async () => {
      const { storage } = memoryStorage();
      const store = await SettingsStore.load(storage);
      const imported = await store.importLegacy({ locale: 'pt-BR', theme: 'light' });
      expect(imported).toEqual({ ...DEFAULT_SETTINGS, locale: 'pt-BR', appearance: LIGHT });
      expect(await store.importLegacy({ locale: 'en', theme: 'dark' })).toEqual(imported);
      expect(storage.write).toHaveBeenCalledTimes(1);
    });

    it('ignores them once settings were stored', async () => {
      const { storage } = memoryStorage(serializeDocument(DEFAULT_SETTINGS));
      const store = await SettingsStore.load(storage);
      expect(await store.importLegacy({ theme: 'light' })).toEqual(DEFAULT_SETTINGS);
      expect(storage.write).not.toHaveBeenCalled();
    });

    it.each([[null], ['dark'], [{ locale: 'xx', theme: 'blue' }]])(
      'takes the defaults for what does not fit (%j)',
      async (value) => {
        const store = await SettingsStore.load(memoryStorage().storage);
        expect(await store.importLegacy(value)).toEqual(DEFAULT_SETTINGS);
      },
    );
  });

  it('stops telling a subscriber that unsubscribed', async () => {
    const store = await SettingsStore.load(memoryStorage().storage);
    const seen = vi.fn();
    store.subscribe(seen)();
    await store.change({ appearance: LIGHT });
    expect(seen).not.toHaveBeenCalled();
  });

  it('keeps the default picture the main process set, whatever the renderer sends', async () => {
    const store = await SettingsStore.load(memoryStorage().storage);
    const picture = 'c'.repeat(64);
    await store.changeWith(({ profile }) => ({ profile: { ...profile, picture } }));
    const renamed = { profile: { ...DEFAULT_SETTINGS.profile, nickname: 'Ana', picture: null } };
    expect((await store.change(renamed)).profile).toMatchObject({ nickname: 'Ana', picture });
  });

  it('computes a change from the settings as stored, refusing one that is not valid', async () => {
    const store = await SettingsStore.load(memoryStorage().storage);
    const rename = (suffix: string) =>
      store.changeWith((current) => ({
        profile: { ...current.profile, nickname: `${current.profile.nickname}${suffix}` },
      }));
    await Promise.all([rename('An'), rename('a')]);
    expect(store.get().profile.nickname).toBe('Ana');
    const invalid = { profile: { nickname: '\u200b' } } as never;
    await expect(store.changeWith(() => invalid)).rejects.toThrow(TypeError);
    expect(store.get().profile.nickname).toBe('Ana');
  });

  test.prop([fc.jsonValue()])('never accepts a change that is not valid', async (change) => {
    const store = await SettingsStore.load(memoryStorage().storage);
    await store.change(change).then(
      (value) => expect(readDocument(serializeDocument(value)).state).toBe('current'),
      (error: unknown) => expect(error).toBeInstanceOf(TypeError),
    );
  });
});

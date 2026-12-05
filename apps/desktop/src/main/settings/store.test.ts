import { fc, test } from '@fast-check/vitest';
import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  DEFAULT_VOICE,
  SETTINGS_VERSION,
} from '../../shared/settings';

import { memoryStorage, settings } from '../test-support/settings';
import { LOST_SETTINGS as LOST, readDocument, serializeDocument } from './document';
import { SettingsStore } from './store';

const LIGHT = { ...DEFAULT_APPEARANCE, theme: 'partycast-light' };
const BOTH = ['nickname', 'picture'];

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
    const servers = { 'https://a.example': { custom: [], sent: {} } };
    const second = store.change({ profile: { ...DEFAULT_SETTINGS.profile, servers } });
    await Promise.all([first, second]);
    const expected = {
      ...DEFAULT_SETTINGS,
      appearance: LIGHT,
      profile: { ...DEFAULT_SETTINGS.profile, servers },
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
    ['a release delay below 0', { voice: { ...DEFAULT_VOICE, releaseDelay: -50 } }],
    ['a release delay above 2 s', { voice: { ...DEFAULT_VOICE, releaseDelay: 2050 } }],
    ['a release delay in fractions', { voice: { ...DEFAULT_VOICE, releaseDelay: 12.5 } }],
    ['an unknown input mode', { voice: { ...DEFAULT_VOICE, inputMode: 'pushToShout' } }],
    ['a hidden member list of no server', { layout: { membersHidden: ['amigos'] } }],
    [
      'a server whose member list is hidden twice',
      { layout: { membersHidden: ['https://a.example', 'https://a.example'] } },
    ],
  ])('rejects %s as a change, writing nothing', async (_, change) => {
    const { storage } = memoryStorage();
    const store = await SettingsStore.load(storage);
    await expect(store.change(change)).rejects.toThrow(TypeError);
    expect(storage.write).not.toHaveBeenCalled();
  });

  test.prop([settings])(
    'accepts any valid settings as a change, but the default nickname and picture',
    async (value) => {
      const store = await SettingsStore.load(memoryStorage().storage);
      const { nickname, picture, unconfirmed } = DEFAULT_SETTINGS.profile;
      const kept = { ...value.profile, nickname, picture, unconfirmed };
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
    expect(store.get()).toEqual(LOST);
    expect(state.backups).toEqual(['{"version": 1, "theme": "li']);
    expect(state.text).toBe(serializeDocument(LOST));
  });

  it('never rewrites a file from a newer version, keeping changes for the session', async () => {
    const warn = quiet();
    const newer = JSON.stringify({ version: SETTINGS_VERSION + 1, future: true });
    const { state, storage } = memoryStorage(newer);
    const store = await SettingsStore.load(storage);
    expect(store.get()).toEqual(LOST);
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
    // Without its profile, the file was damaged there too.
    expect(store.get()).toEqual({ ...LOST, appearance: LIGHT });
    expect(state.backups).toEqual([original]);
    expect(readDocument(state.text).state).toBe('current');
  });

  it('starts even when the file cannot be read or rewritten', async () => {
    const warn = quiet();
    const unreadable = memoryStorage();
    unreadable.storage.read.mockRejectedValueOnce(new Error('EACCES'));
    expect((await SettingsStore.load(unreadable.storage)).get()).toEqual(LOST);
    const readOnly = memoryStorage('garbage');
    readOnly.storage.write.mockRejectedValueOnce(new Error('EROFS'));
    expect((await SettingsStore.load(readOnly.storage)).get()).toEqual(LOST);
    expect(warn).toHaveBeenCalledWith('Could not rewrite the settings file', expect.any(Error));
  });

  it('marks each default field lost, and keeps the mark across launches', async () => {
    quiet();
    const unconfirmed = async (text: string | undefined, fail = false) => {
      const { storage, state } = memoryStorage(text);
      if (fail) {
        storage.read.mockRejectedValueOnce(new Error('EACCES'));
      }
      const loaded = (await SettingsStore.load(storage)).get().profile.unconfirmed;
      const next = (await SettingsStore.load(memoryStorage(state.text).storage)).get();
      return [loaded, next.profile.unconfirmed];
    };
    const saved = serializeDocument(DEFAULT_SETTINGS);
    const older = JSON.stringify({ ...DEFAULT_SETTINGS, version: SETTINGS_VERSION - 1 });
    const newer = JSON.stringify({ ...DEFAULT_SETTINGS, version: SETTINGS_VERSION + 1 });
    const damaged = JSON.stringify({
      ...DEFAULT_SETTINGS,
      version: SETTINGS_VERSION,
      profile: { ...DEFAULT_SETTINGS.profile, picture: 'not a digest' },
    });
    expect(await unconfirmed(saved)).toEqual([[], []]);
    expect(await unconfirmed(older)).toEqual([[], []]);
    expect(await unconfirmed(undefined)).toEqual([[], []]);
    expect(await unconfirmed('garbage')).toEqual([BOTH, BOTH]);
    expect(await unconfirmed(damaged)).toEqual([['picture'], ['picture']]);
    // A newer file is left alone; this session alone waits.
    expect((await unconfirmed(newer))[0]).toEqual(BOTH);
    expect((await unconfirmed(saved, true))[0]).toEqual(BOTH);
  });

  it('lets only the main process confirm a field', async () => {
    quiet();
    const store = await SettingsStore.load(memoryStorage('garbage').storage);
    const renderer = { profile: { ...store.get().profile, unconfirmed: [], nickname: 'Ana' } };
    expect((await store.change(renderer)).profile).toMatchObject({
      nickname: '',
      unconfirmed: BOTH,
    });
    const confirmed = await store.changeWith(({ profile }) => ({
      profile: { ...profile, unconfirmed: ['picture'] },
    }));
    expect(confirmed.profile.unconfirmed).toEqual(['picture']);
  });

  it('keeps a file it could not read until the person confirms a field, then copies it', async () => {
    quiet();
    const { state, storage } = memoryStorage('{"version": 6}');
    storage.read.mockRejectedValueOnce(new Error('EIO'));
    const store = await SettingsStore.load(storage);
    // Changes made on the person's behalf, such as a server recorded, last this session.
    expect((await store.change({ locale: 'pt-BR' })).locale).toBe('pt-BR');
    expect(await store.importLegacy({ theme: 'light' })).toMatchObject({ locale: 'pt-BR' });
    expect(storage.write).not.toHaveBeenCalled();
    const confirm = () =>
      store.changeWith(({ profile }) => ({ profile: { ...profile, unconfirmed: ['picture'] } }));
    storage.backUp.mockRejectedValueOnce(new Error('EIO'));
    await expect(confirm()).rejects.toThrow('EIO');
    expect(storage.write).not.toHaveBeenCalled();
    expect((await confirm()).profile.unconfirmed).toEqual(['picture']);
    expect(state.backups).toEqual(['{"version": 6}']);
    expect(readDocument(state.text).settings).toMatchObject({ locale: 'pt-BR' });
    await store.change({ locale: 'en' });
    expect(storage.write).toHaveBeenCalledTimes(2);
    expect(state.backups).toHaveLength(1);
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

  it('keeps the default nickname and picture main set, whatever the renderer sends', async () => {
    const store = await SettingsStore.load(memoryStorage().storage);
    const picture = 'c'.repeat(64);
    await store.changeWith(({ profile }) => ({
      profile: { ...profile, nickname: 'Ana', picture },
    }));
    // A change built on the settings before, as a stale window would send it.
    const stale = { profile: { ...DEFAULT_SETTINGS.profile, nickname: 'Bia', picture: null } };
    expect((await store.change(stale)).profile).toMatchObject({ nickname: 'Ana', picture });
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

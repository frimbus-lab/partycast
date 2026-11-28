import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { DEFAULT_DEVICES } from '../../shared/devices';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  DEFAULT_UPDATES,
  DEFAULT_VOICE,
  DEFAULT_WINDOW,
  SETTINGS_VERSION,
} from '../../shared/settings';
import { settings } from '../test-support/settings';
import { MIGRATIONS, readDocument, serializeDocument, upgrade } from './document';

describe('settings.json', () => {
  it('uses the defaults when there is no file', () => {
    expect(readDocument(undefined)).toEqual({ settings: DEFAULT_SETTINGS, state: 'missing' });
  });

  test.prop([settings])('reads back exactly what it writes', (value) => {
    const text = serializeDocument(value);
    expect(JSON.parse(text).version).toBe(SETTINGS_VERSION);
    expect(readDocument(text)).toEqual({ settings: value, state: 'current' });
  });

  it.each([
    ['not JSON', '{"version": 1,'],
    ['not an object', '[1]'],
    ['null', 'null'],
    ['without a version', '{"theme": "light"}'],
    ['version 0, which only local storage had', JSON.stringify({ version: 0, theme: 'light' })],
    ['a fractional version', JSON.stringify({ version: 0.5 })],
  ])('cannot trust a file %s, and uses the defaults', (_, text) => {
    expect(readDocument(text)).toEqual({ settings: DEFAULT_SETTINGS, state: 'unreadable' });
  });

  it('leaves a file from a newer version alone, using the defaults', () => {
    const text = JSON.stringify({ version: SETTINGS_VERSION + 1, theme: 'light' });
    expect(readDocument(text)).toEqual({ settings: DEFAULT_SETTINGS, state: 'newer' });
  });

  it('keeps each valid setting and replaces only the ones that do not fit', () => {
    const text = JSON.stringify({
      version: SETTINGS_VERSION,
      locale: 'pt-BR',
      theme: 'sepia',
      profile: { nickname: '  Ana  ' },
      unknown: true,
    });
    expect(readDocument(text)).toEqual({
      settings: { ...DEFAULT_SETTINGS, locale: 'pt-BR' },
      state: 'rewrite',
    });
  });

  it('never makes a server follow the default profile because the file is damaged', () => {
    const read = (servers: unknown) =>
      readDocument(JSON.stringify({ version: SETTINGS_VERSION, profile: { servers } })).settings
        .profile.servers;
    const sent = { nickname: '', picture: null };
    expect(
      read({
        'https://a.example': { follows: true, sent },
        'https://b.example': { follows: 'yes' },
        'https://c.example': { follows: true, sent: { nickname: 7 } },
      }),
    ).toEqual({
      'https://a.example': { follows: true, sent },
      'https://b.example': { follows: false },
      'https://c.example': { follows: false },
    });
    expect(read({ 'not an origin': { follows: true, sent: null } })).toEqual({});
    expect(read([])).toEqual({});
  });

  it('rewrites a valid file that this version would write differently', () => {
    const text = JSON.stringify({ version: SETTINGS_VERSION, ...DEFAULT_SETTINGS });
    expect(readDocument(text)).toEqual({ settings: DEFAULT_SETTINGS, state: 'rewrite' });
  });

  test.prop([fc.jsonValue().map((value) => JSON.stringify(value))])(
    'always yields valid settings, whatever the file holds',
    (text) => {
      const { settings: read } = readDocument(text);
      expect(readDocument(serializeDocument(read)).state).toBe('current');
    },
  );

  test.prop([
    fc.record({ version: fc.constant(SETTINGS_VERSION) }),
    fc.dictionary(fc.string(), fc.jsonValue()),
  ])('repairs any object of the current version into valid settings', (head, fields) => {
    const { settings: read } = readDocument(JSON.stringify({ ...fields, ...head }));
    expect(readDocument(serializeDocument(read)).state).toBe('current');
  });
});

describe('migrations', () => {
  it('adds the devices in version 3, each "System default"', () => {
    const v2 = {
      version: 2,
      locale: 'en',
      appearance: DEFAULT_APPEARANCE,
      profile: { nickname: '' },
    };
    expect(readDocument(JSON.stringify(v2)).settings.devices).toEqual(DEFAULT_DEVICES);
  });

  it('adds voice in version 4: voice activity, and no volumes yet', () => {
    const v3 = { ...DEFAULT_SETTINGS, version: 3, voice: undefined };
    expect(readDocument(JSON.stringify(v3)).settings.voice).toEqual(DEFAULT_VOICE);
  });

  it('turns on automatic updates and the tray in version 5, keeping everything else', () => {
    const v4 = { ...DEFAULT_SETTINGS, locale: 'pt-BR', version: 4 };
    const { updates: _, window: __, ...fields } = v4;
    const loaded = readDocument(JSON.stringify(fields));
    expect(loaded.state).toBe('rewrite');
    expect(loaded.settings).toEqual({ ...DEFAULT_SETTINGS, locale: 'pt-BR' });
    expect(loaded.settings.updates).toEqual({ automatic: true });
    expect(loaded.settings.window).toEqual({ closeToTray: true });
  });

  it('keeps a choice about updates or the tray that fits, and resets one that does not', () => {
    const updates = { automatic: false };
    const window = { closeToTray: 'yes' };
    const text = JSON.stringify({ ...DEFAULT_SETTINGS, version: 5, updates, window });
    const { settings } = readDocument(text);
    expect(settings.updates).toEqual({ automatic: false });
    expect(settings.window).toEqual(DEFAULT_WINDOW);
  });

  it('keeps each voice setting that fits, and resets one that does not', () => {
    const voice = { inputMode: 'pushToTalk', pushToTalkKey: 'no spaces', volumes: { a: 1 } };
    const text = JSON.stringify({ ...DEFAULT_SETTINGS, version: SETTINGS_VERSION, voice });
    expect(readDocument(text).settings.voice).toEqual({
      ...DEFAULT_VOICE,
      inputMode: 'pushToTalk',
    });
  });

  it('keeps each remembered device, and forgets one that does not fit', () => {
    const devices = {
      microphone: { id: 'a1', label: 'USB Headset' },
      speaker: { id: '' },
      camera: 7,
    };
    const text = JSON.stringify({ ...DEFAULT_SETTINGS, version: SETTINGS_VERSION, devices });
    expect(readDocument(text).settings.devices).toEqual({
      microphone: { id: 'a1', label: 'USB Headset' },
      speaker: null,
      camera: null,
    });
  });

  it('turns version 1’s dark or light theme into the PartyCast theme of that scheme', () => {
    const v1 = { version: 1, locale: 'en', theme: 'light', profile: { nickname: 'Ana' } };
    expect(readDocument(JSON.stringify(v1))).toEqual({
      settings: {
        locale: 'en',
        appearance: { ...DEFAULT_APPEARANCE, theme: 'partycast-light' },
        profile: { ...DEFAULT_SETTINGS.profile, nickname: 'Ana' },
        devices: DEFAULT_DEVICES,
        voice: DEFAULT_VOICE,
        updates: DEFAULT_UPDATES,
        window: DEFAULT_WINDOW,
      },
      state: 'rewrite',
    });
    expect(upgrade({ theme: 'dark' }, 1).appearance.theme).toBe('partycast-dark');
  });

  it('has one per version', () => {
    expect(MIGRATIONS).toHaveLength(SETTINGS_VERSION);
  });

  it('brings local storage preferences (version 0) forward, keeping what fits', () => {
    expect(upgrade({ locale: 'pt-BR', theme: 'light' }, 0)).toEqual({
      locale: 'pt-BR',
      appearance: { ...DEFAULT_APPEARANCE, theme: 'partycast-light' },
      profile: DEFAULT_SETTINGS.profile,
      devices: DEFAULT_DEVICES,
      voice: DEFAULT_VOICE,
      updates: DEFAULT_UPDATES,
      window: DEFAULT_WINDOW,
    });
    expect(upgrade({ locale: 'fr', theme: 7, extra: 'x' }, 0)).toEqual(DEFAULT_SETTINGS);
  });
});

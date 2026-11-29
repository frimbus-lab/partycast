import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { DEFAULT_DEVICES } from '../../shared/devices';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_LAYOUT,
  DEFAULT_SETTINGS,
  DEFAULT_UPDATES,
  DEFAULT_VOICE,
  DEFAULT_WINDOW,
  MAX_PROFILE_SERVERS,
  OWN_FIELDS,
  SETTINGS_VERSION,
} from '../../shared/settings';
import { settings } from '../test-support/settings';
import { LOST_SETTINGS, MIGRATIONS, readDocument, serializeDocument, upgrade } from './document';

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
  ])('cannot trust a file %s, and uses the defaults, none confirmed', (_, text) => {
    expect(readDocument(text)).toEqual({ settings: LOST_SETTINGS, state: 'unreadable' });
    expect(LOST_SETTINGS.profile.unconfirmed).toEqual(['nickname', 'picture']);
  });

  it('leaves a file from a newer version alone, using the defaults, none confirmed', () => {
    const text = JSON.stringify({ version: SETTINGS_VERSION + 1, theme: 'light' });
    expect(readDocument(text)).toEqual({ settings: LOST_SETTINGS, state: 'newer' });
  });

  it('keeps each valid setting and replaces only the ones that do not fit', () => {
    const text = JSON.stringify({
      version: SETTINGS_VERSION,
      locale: 'pt-BR',
      theme: 'sepia',
      profile: { nickname: '  Ana  ' },
      unknown: true,
    });
    // The nickname did not fit, and the picture is missing: both wait to be confirmed.
    expect(readDocument(text)).toEqual({
      settings: { ...LOST_SETTINGS, locale: 'pt-BR' },
      state: 'migrated',
    });
  });

  it('marks each default field lost, and only those', () => {
    const digest = 'c'.repeat(64);
    const intact = { nickname: 'Ana', picture: digest, servers: {}, unconfirmed: [] };
    const lost = (profile: unknown, version = SETTINGS_VERSION) =>
      readDocument(JSON.stringify({ ...DEFAULT_SETTINGS, version, profile })).settings.profile
        .unconfirmed;
    expect(lost(intact)).toEqual([]);
    expect(lost({ ...intact, nickname: 7 })).toEqual(['nickname']);
    expect(lost({ ...intact, picture: 'not a digest' })).toEqual(['picture']);
    expect(lost('not a profile')).toEqual(['nickname', 'picture']);
    // A key missing is lost from the version that always wrote it on.
    expect(lost({ nickname: 'Ana', servers: {}, unconfirmed: [] })).toEqual(['picture']);
    expect(lost({ nickname: 'Ana', servers: {} }, 4)).toEqual(['picture']);
    expect(lost({ nickname: 'Ana' }, 3)).toEqual([]);
    expect(lost({ picture: null }, 1)).toEqual(['nickname']);
    // A mark that does not fit, or is missing from this version, covers every field.
    expect(lost({ ...intact, unconfirmed: 'yes' })).toEqual(['nickname', 'picture']);
    expect(lost({ ...intact, unconfirmed: undefined })).toEqual(['nickname', 'picture']);
    expect(lost({ ...intact, unconfirmed: ['picture'] })).toEqual(['picture']);
  });

  it('marks no default field for one damaged server record, which keeps its own fields', () => {
    const lost = (servers: unknown, version: number) => {
      const profile = { nickname: 'Ana', picture: null, servers, unconfirmed: [] };
      const text = JSON.stringify({ ...DEFAULT_SETTINGS, version, profile });
      return readDocument(text).settings.profile;
    };
    const damaged = { 'https://a.example': { follows: 'x', custom: 'y' } };
    expect(lost(damaged, SETTINGS_VERSION)).toMatchObject({
      unconfirmed: [],
      servers: { 'https://a.example': OWN_FIELDS },
    });
    expect(lost(damaged, 5).unconfirmed).toEqual([]);
    expect(lost(damaged, 4).unconfirmed).toEqual([]);
  });

  it('marks every default field when the servers’ records are lost as a whole', () => {
    const lost = (profile: Record<string, unknown>, version = SETTINGS_VERSION) => {
      const intact = { nickname: 'Ana', picture: null, unconfirmed: [], ...profile };
      const text = JSON.stringify({ ...DEFAULT_SETTINGS, version, profile: intact });
      return readDocument(text).settings.profile;
    };
    const both = ['nickname', 'picture'];
    expect(lost({ servers: 'garbage' })).toEqual({
      nickname: 'Ana',
      picture: null,
      servers: {},
      unconfirmed: both,
    });
    expect(lost({ servers: null }).unconfirmed).toEqual(both);
    expect(lost({ servers: [] }).unconfirmed).toEqual(both);
    expect(lost({ servers: { 'not an origin': OWN_FIELDS } }).unconfirmed).toEqual(both);
    const many = Object.fromEntries(
      Array.from({ length: MAX_PROFILE_SERVERS + 1 }, (_, index) => [
        `https://s${index}.example`,
        OWN_FIELDS,
      ]),
    );
    expect(lost({ servers: many }).unconfirmed).toEqual(both);
    expect(lost({}).unconfirmed).toEqual(both);
    expect(lost({}, 4).unconfirmed).toEqual(both);
    expect(lost({ servers: [] }, 5).unconfirmed).toEqual(both);
    expect(lost({ servers: 'garbage' }, 5).unconfirmed).toEqual(both);
    // Before version 4, there were no servers' records to lose.
    expect(lost({}, 3).unconfirmed).toEqual([]);
  });

  it('keeps every field of a server whose record is damaged its own', () => {
    const read = (servers: unknown) =>
      readDocument(JSON.stringify({ version: SETTINGS_VERSION, profile: { servers } })).settings
        .profile.servers;
    const kept = { custom: ['nickname'], sent: { picture: null } };
    expect(
      read({
        'https://a.example': kept,
        'https://b.example': { custom: ['nickname', 'nickname'], sent: {} },
        'https://c.example': { custom: ['mood'], sent: {} },
        'https://d.example': { custom: [], sent: { nickname: 7 } },
      }),
    ).toEqual({
      'https://a.example': kept,
      'https://b.example': OWN_FIELDS,
      'https://c.example': OWN_FIELDS,
      'https://d.example': OWN_FIELDS,
    });
    // A bad origin costs only its own record; past the limit, the rest are dropped.
    expect(read({ 'not an origin': OWN_FIELDS, 'https://a.example': kept })).toEqual({
      'https://a.example': kept,
    });
    const many = Object.fromEntries(
      Array.from({ length: MAX_PROFILE_SERVERS + 2 }, (_, index) => [
        `https://s${index}.example`,
        kept,
      ]),
    );
    expect(Object.keys(read(many))).toHaveLength(MAX_PROFILE_SERVERS);
    expect(read([])).toEqual({});
  });

  it('rewrites a valid file that this version would write differently', () => {
    const text = JSON.stringify({ version: SETTINGS_VERSION, ...DEFAULT_SETTINGS });
    expect(readDocument(text)).toEqual({ settings: DEFAULT_SETTINGS, state: 'migrated' });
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

  it('adds the share quality in version 7, Balanced, keeping the rest of voice', () => {
    const { shareQuality: _, ...v6Voice } = { ...DEFAULT_VOICE, inputMode: 'pushToTalk' as const };
    const v6 = { ...DEFAULT_SETTINGS, version: 6, voice: v6Voice };
    const loaded = readDocument(JSON.stringify(v6));
    expect(loaded.state).toBe('migrated');
    expect(loaded.settings.voice).toEqual({
      ...DEFAULT_VOICE,
      inputMode: 'pushToTalk',
      shareQuality: 'standard',
    });
    const odd = readDocument(JSON.stringify({ ...v6, voice: 'loud' }));
    expect(odd.settings.voice).toEqual(DEFAULT_VOICE);
  });

  it('keeps a share quality that fits, and resets one that does not', () => {
    const at = (shareQuality: unknown) =>
      readDocument(
        JSON.stringify({
          ...DEFAULT_SETTINGS,
          version: SETTINGS_VERSION,
          voice: { ...DEFAULT_VOICE, shareQuality },
        }),
      ).settings.voice.shareQuality;
    expect(at('highest')).toBe('highest');
    expect(at('ultra')).toBe('standard');
  });

  it('turns on automatic updates and the tray in version 5, keeping everything else', () => {
    const v4 = { ...DEFAULT_SETTINGS, locale: 'pt-BR', version: 4 };
    const { updates: _, window: __, ...fields } = v4;
    const loaded = readDocument(JSON.stringify(fields));
    expect(loaded.state).toBe('migrated');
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
        layout: DEFAULT_LAYOUT,
      },
      state: 'migrated',
    });
    expect(upgrade({ theme: 'dark' }, 1).appearance.theme).toBe('partycast-dark');
  });

  it('keeps the servers whose member list was hidden, dropping what does not fit', () => {
    const hidden = ['https://a.example', 'nope', 'https://a.example', 42, 'https://b.example'];
    const stored = JSON.stringify({ version: 6, layout: { membersHidden: hidden } });
    expect(readDocument(stored).settings.layout).toEqual({
      membersHidden: ['https://a.example', 'https://b.example'],
    });
    const damaged = JSON.stringify({ version: 6, layout: 'wide' });
    expect(readDocument(damaged).settings.layout).toEqual(DEFAULT_LAYOUT);
  });

  it('starts a new install in PartyCast Classic, and keeps the theme a stored file names', () => {
    expect(readDocument(undefined).settings.appearance.theme).toBe('partycast-classic');
    const appearance = { ...DEFAULT_APPEARANCE, theme: 'partycast-dark' };
    const stored = serializeDocument({ ...DEFAULT_SETTINGS, appearance });
    expect(readDocument(stored).settings.appearance.theme).toBe('partycast-dark');
  });

  it('keeps in version 6 what a version 5 file decided for each server, field by field', () => {
    const sent = { nickname: 'Ana', picture: null };
    const servers = {
      'https://a.example': { follows: false },
      'https://b.example': { follows: true, sent },
      'https://c.example': { follows: true, sent: null },
      'https://d.example': 'garbage',
    };
    // Version 5 as the update settings wrote it: the earlier profile shape, then updates
    // and the tray.
    const updates = { automatic: false };
    const window = { closeToTray: false };
    const profile = { nickname: 'Ana', picture: null, servers };
    const v5 = { ...DEFAULT_SETTINGS, version: 5, profile, updates, window };
    const loaded = readDocument(JSON.stringify(v5));
    expect(loaded.state).toBe('migrated');
    expect(loaded.settings).toMatchObject({ updates, window });
    expect(loaded.settings.profile).toEqual({
      nickname: 'Ana',
      picture: null,
      unconfirmed: [],
      servers: {
        'https://a.example': OWN_FIELDS,
        'https://b.example': { custom: [], sent },
        'https://c.example': { custom: [], sent: {} },
        'https://d.example': OWN_FIELDS,
      },
    });
  });

  it.each([
    ['sent without its picture', { follows: true, sent: { nickname: 'Ana' } }],
    ['nothing sent', { follows: true }],
    ['a key version 5 never wrote', { follows: true, sent: null, mood: 'x' }],
    ['its own profile, with a key it never had', { follows: false, sent: null }],
    ['a nickname not normalized', { follows: true, sent: { nickname: ' Ana', picture: null } }],
  ])('keeps every field of a version 5 record with %s its own', (_, record) => {
    const profile = { nickname: 'Ana', picture: null, servers: { 'https://a.example': record } };
    const text = JSON.stringify({ ...DEFAULT_SETTINGS, version: 5, profile });
    expect(readDocument(text).settings.profile).toEqual({
      ...profile,
      servers: { 'https://a.example': OWN_FIELDS },
      unconfirmed: [],
    });
  });

  it('brings a version 4 profile with servers following the default to version 6', () => {
    const digest = 'c'.repeat(64);
    const sent = { nickname: 'Ana', picture: digest };
    const servers = {
      'https://a.example': { follows: true, sent },
      'https://b.example': { follows: false },
    };
    const { updates: _, window: __, ...v4 } = { ...DEFAULT_SETTINGS, version: 4 };
    const profile = { nickname: 'Ana', picture: digest, servers };
    expect(readDocument(JSON.stringify({ ...v4, profile }))).toEqual({
      settings: {
        ...DEFAULT_SETTINGS,
        profile: {
          nickname: 'Ana',
          picture: digest,
          unconfirmed: [],
          servers: { 'https://a.example': { custom: [], sent }, 'https://b.example': OWN_FIELDS },
        },
      },
      state: 'migrated',
    });
  });

  it('passes on a version 5 file that already lists each server’s fields', () => {
    // As a development build of this change wrote version 5, before the update settings
    // took that number, with the mark for the whole profile it had then.
    const servers = {
      'https://a.example': { custom: ['nickname'], sent: { picture: null } },
      'https://b.example': { custom: [], sent: { nickname: 'Ana' } },
    };
    const read = (profile: unknown) =>
      readDocument(JSON.stringify({ ...DEFAULT_SETTINGS, version: 5, profile })).settings.profile;
    const profile = { nickname: 'Ana', picture: null, servers };
    const lost = read({ ...profile, unconfirmed: true });
    expect(lost).toEqual({ ...profile, unconfirmed: ['nickname', 'picture'] });
    expect(read({ ...profile, unconfirmed: false })).toEqual({ ...profile, unconfirmed: [] });
    // Migrating what came out again changes nothing.
    expect(read(lost)).toEqual(lost);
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
      layout: DEFAULT_LAYOUT,
    });
    expect(upgrade({ locale: 'fr', theme: 7, extra: 'x' }, 0)).toEqual(DEFAULT_SETTINGS);
  });
});

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_APPEARANCE,
  DEFAULT_LAYOUT,
  DEFAULT_NOTICES,
  DEFAULT_SETTINGS,
  DEFAULT_VOICE,
  DEFAULT_WINDOW,
  MAX_PROFILE_SERVERS,
  OWN_FIELDS,
  SETTINGS_VERSION,
} from '../../shared/settings';
import { settings } from '../test-support/settings';
import { LOST_SETTINGS, OLDEST_VERSION, readDocument, serializeDocument } from './document';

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
    ['from before the oldest release', JSON.stringify({ version: OLDEST_VERSION - 1 })],
    ['version 0', JSON.stringify({ version: 0, theme: 'light' })],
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
    // A key missing is lost, in a file of any version read.
    expect(lost({ nickname: 'Ana', servers: {}, unconfirmed: [] })).toEqual(['picture']);
    expect(lost({ picture: null, servers: {}, unconfirmed: [] }, OLDEST_VERSION)).toEqual([
      'nickname',
    ]);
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
    expect(lost(damaged, OLDEST_VERSION).unconfirmed).toEqual([]);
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
    expect(lost({}, OLDEST_VERSION).unconfirmed).toEqual(both);
    expect(lost({ servers: 'garbage' }, OLDEST_VERSION).unconfirmed).toEqual(both);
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

describe('a file an older version wrote', () => {
  it('keeps a choice about updates or the tray that fits, and resets one that does not', () => {
    const updates = { automatic: false };
    const window = { closeToTray: 'yes' };
    const text = JSON.stringify({ ...DEFAULT_SETTINGS, version: OLDEST_VERSION, updates, window });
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

  it('reads a file from before notices were kept as nothing dismissed', () => {
    const { notices: _, ...before } = DEFAULT_SETTINGS;
    const text = JSON.stringify({ version: SETTINGS_VERSION, ...before });
    expect(readDocument(text).settings.notices).toEqual(DEFAULT_NOTICES);
    const dismissed = { ...DEFAULT_SETTINGS, notices: { identityDismissed: true } };
    const kept = JSON.stringify({ version: SETTINGS_VERSION, ...dismissed });
    expect(readDocument(kept).settings.notices).toEqual({ identityDismissed: true });
    const damaged = JSON.stringify({ version: SETTINGS_VERSION, notices: 'yes' });
    expect(readDocument(damaged).settings.notices).toEqual(DEFAULT_NOTICES);
  });

  it('keeps the servers whose member list was hidden, dropping what does not fit', () => {
    const hidden = ['https://a.example', 'nope', 'https://a.example', 42, 'https://b.example'];
    const stored = JSON.stringify({ version: OLDEST_VERSION, layout: { membersHidden: hidden } });
    expect(readDocument(stored).settings.layout).toEqual({
      membersHidden: ['https://a.example', 'https://b.example'],
    });
    const damaged = JSON.stringify({ version: OLDEST_VERSION, layout: 'wide' });
    expect(readDocument(damaged).settings.layout).toEqual(DEFAULT_LAYOUT);
  });

  it('starts a new install in PartyCast Classic, and keeps the theme a stored file names', () => {
    expect(readDocument(undefined).settings.appearance.theme).toBe('partycast-classic');
    const appearance = { ...DEFAULT_APPEARANCE, theme: 'partycast-dark' };
    const stored = serializeDocument({ ...DEFAULT_SETTINGS, appearance });
    expect(readDocument(stored).settings.appearance.theme).toBe('partycast-dark');
  });

  it('gives every setting added since the oldest version its default', () => {
    const { layout: _, notices: __, ...kept } = { ...DEFAULT_SETTINGS, locale: 'pt-BR' as const };
    const voice = { inputMode: 'pushToTalk', pushToTalkKey: 'KeyV', volumes: {} };
    const oldest = JSON.stringify({ version: OLDEST_VERSION, ...kept, voice });
    expect(readDocument(oldest)).toEqual({
      settings: {
        ...DEFAULT_SETTINGS,
        locale: 'pt-BR',
        voice: { ...DEFAULT_VOICE, inputMode: 'pushToTalk', pushToTalkKey: 'KeyV' },
      },
      state: 'migrated',
    });
  });

  it.each(
    Array.from({ length: SETTINGS_VERSION - OLDEST_VERSION }, (_, index) => OLDEST_VERSION + index),
  )('rewrites a file of version %i as this version writes it', (version) => {
    const loaded = readDocument(JSON.stringify({ version, ...DEFAULT_SETTINGS }));
    expect(loaded).toEqual({ settings: DEFAULT_SETTINGS, state: 'migrated' });
    expect(readDocument(serializeDocument(loaded.settings)).state).toBe('current');
  });
});

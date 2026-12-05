import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  fuzzyScore,
  MAX_RESULTS,
  PREFIXES,
  parseQuery,
  rankItems,
  rankSwitcher,
  type SwitcherItem,
  type SwitcherKind,
} from './ranking';
import type { SearchableSetting } from './settings';

const item = (name: string, overrides: Partial<SwitcherItem> = {}): SwitcherItem => ({
  kind: 'channel',
  origin: 'https://a.example',
  channelId: name.length,
  name,
  server: 'Os Amigos',
  unread: false,
  mentions: 0,
  ...overrides,
});

describe('quick switcher ranking', () => {
  it('matches the query’s characters in order, ignoring accents and case', () => {
    expect(fuzzyScore('gn', 'game-night')).toBeDefined();
    expect(fuzzyScore('GNT', 'game-night')).toBeDefined();
    expect(fuzzyScore('ng', 'game-night')).toBeDefined();
    expect(fuzzyScore('xz', 'game-night')).toBeUndefined();
    expect(fuzzyScore('musica', 'música')).toBeDefined();
    expect(fuzzyScore('  ', 'anything')).toBe(0);
  });

  it('scores a prefix and word starts above scattered letters', () => {
    const prefix = fuzzyScore('gen', 'general') ?? 0;
    const words = fuzzyScore('gn', 'game-night') ?? 0;
    const scattered = fuzzyScore('gn', 'aggregation') ?? 0;
    expect(prefix).toBeGreaterThan(scattered);
    expect(words).toBeGreaterThan(scattered);
  });

  it('puts the better match first, even above an unread worse one', () => {
    const items = [item('garden-news', { unread: true, mentions: 3 }), item('general')];
    expect(rankItems(items, 'gen').map((entry) => entry.name)).toEqual(['general', 'garden-news']);
  });

  it('breaks ties by mentions, then unread, then the given order', () => {
    const items = [
      item('general'),
      item('gaming', { unread: true }),
      item('game-night', { mentions: 2, unread: true }),
      item('aggregation'),
      item('clips'),
    ];
    expect(rankItems(items, 'ga').map((entry) => entry.name)).toEqual([
      'game-night',
      'gaming',
      'general',
      'aggregation',
    ]);
    expect(rankItems(items, '').map((entry) => entry.name)).toEqual([
      'game-night',
      'gaming',
      'general',
      'aggregation',
      'clips',
    ]);
  });

  test.prop([
    fc.array(fc.string({ maxLength: 10 }), { maxLength: 40 }),
    fc.string({ maxLength: 3 }),
  ])('offers only matches, a bounded number of them, best match first', (names, query) => {
    const items = names.map((name, index) => item(name, { unread: index % 3 === 0 }));
    const ranked = rankItems(items, query);
    expect(ranked.length).toBeLessThanOrEqual(MAX_RESULTS);
    const scores = ranked.map((entry) => fuzzyScore(query, entry.name) ?? Number.NaN);
    expect(scores.every((score) => !Number.isNaN(score))).toBe(true);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });
});

const setting = (label: string, words = ''): SearchableSetting => ({
  id: 'nickname',
  label,
  words,
  section: 'My Profile',
});

const places = [
  {
    kind: 'server',
    origin: 'https://a.example',
    name: 'Os Amigos',
    server: 'Os Amigos',
    unread: false,
    mentions: 0,
  } satisfies SwitcherItem,
  item('general'),
  item('game-night'),
  item('Lounge', { kind: 'voice', channelId: 9 }),
  item('Gaming room', { kind: 'voice', channelId: 10 }),
];
const settings = [setting('Release delay', 'PTT'), setting('Language', 'idioma')];
const sources = { places, settings };
const names = (query: string) =>
  rankSwitcher(sources, query).map((result) =>
    result.kind === 'setting' ? `> ${result.label}` : result.name,
  );

describe('quick switcher prefixes', () => {
  it('read a leading #, !, * or > as the kind, after any spaces, and keep the rest', () => {
    expect(parseQuery('#gen')).toEqual({ kind: 'channel', text: 'gen' });
    expect(parseQuery('  !lou')).toEqual({ kind: 'voice', text: 'lou' });
    expect(parseQuery('*')).toEqual({ kind: 'server', text: '' });
    expect(parseQuery('>ptt')).toEqual({ kind: 'setting', text: 'ptt' });
    expect(parseQuery('ge#n')).toEqual({ text: 'ge#n' });
  });

  it('keep only text channels, voice channels, servers or settings', () => {
    expect(names('#g')).toEqual(['general', 'game-night']);
    expect(names('!')).toEqual(['Lounge', 'Gaming room']);
    expect(names('*')).toEqual(['Os Amigos']);
    expect(names('>')).toEqual(['> Release delay', '> Language']);
    expect(names('>ptt')).toEqual(['> Release delay']);
  });

  it('put settings after every place without a prefix, and only from two characters typed', () => {
    const placesFirst = rankItems(places, 'ge').map((place) => place.name);
    expect(placesFirst).toEqual(['general', 'game-night', 'Lounge']);
    expect(names('ge')).toEqual([...placesFirst, '> Language']);
    expect(names('')).toEqual(['Os Amigos', 'general', 'game-night', 'Lounge', 'Gaming room']);
    expect(names(' ')).not.toContain('> Language');
    expect(names('g')).not.toContain('> Language');
  });

  it('offer at most MAX_RESULTS, places first', () => {
    const many = Array.from({ length: MAX_RESULTS }, (_, index) => item(`la-${index}`));
    const found = rankSwitcher({ places: many, settings }, 'la');
    expect(found).toHaveLength(MAX_RESULTS);
    expect(found.every((result) => result.kind === 'channel')).toBe(true);
  });

  const kinds = Object.entries(PREFIXES) as [string, SwitcherKind][];
  const letters = fc.string({ unit: fc.constantFrom(...'aeglnoru '.split('')), maxLength: 4 });
  test.prop([fc.constantFrom(...kinds), letters])(
    'never return a result of another kind',
    ([prefix, kind], text) => {
      const found = rankSwitcher(sources, `${prefix}${text}`);
      expect(found.every((result) => result.kind === kind)).toBe(true);
    },
  );
});

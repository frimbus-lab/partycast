import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { fuzzyScore, MAX_RESULTS, rankItems, type SwitcherItem } from './ranking';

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

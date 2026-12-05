import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { createTranslator, LOCALES } from '../i18n/translate';
import { searchableSettings } from '../settings/search/SettingsSearch';
import { rankSettings, type SearchableSetting, settingScore } from './settings';

const setting = (label: string, words = ''): SearchableSetting => ({
  id: 'nickname',
  label,
  words,
  section: 'My Profile',
});

/** Unaccented lower-case letters, which every generated text is made of. */
const LETTERS = 'abcdeiouns'.split('');
const ACCENTED: Readonly<Record<string, string>> = {
  a: 'á',
  e: 'ê',
  i: 'í',
  o: 'õ',
  u: 'ü',
  c: 'ç',
};
const word = fc.string({ unit: fc.constantFrom(...LETTERS), minLength: 1, maxLength: 6 });
const text = fc.array(word, { minLength: 1, maxLength: 4 }).map((words) => words.join(' '));
const query = fc.string({ unit: fc.constantFrom(...LETTERS, ' '), maxLength: 6 });
const settings = fc.array(
  fc.record({ label: text, words: text }).map(({ label, words }) => setting(label, words)),
  { maxLength: 12 },
);
const ids = (found: readonly SearchableSetting[]) =>
  found.map((entry) => entry.label + entry.words);

describe('matching settings', () => {
  it('ignores case and accents, in the label and the extra words', () => {
    expect(settingScore('audio', setting('Áudio'))).toBeDefined();
    expect(settingScore('ÁUDIO', setting('audio'))).toBeDefined();
    expect(settingScore('ptt', setting('Input mode', 'push to talk, PTT'))).toBeDefined();
    expect(settingScore('xyz', setting('Input mode', 'PTT'))).toBeUndefined();
  });

  it('needs every word typed, in any order', () => {
    expect(settingScore('mode dark', setting('Theme', 'dark mode'))).toBeDefined();
    expect(settingScore('dark night', setting('Theme', 'dark mode'))).toBeUndefined();
  });

  it('ranks word starts above words found inside, and the label above the extra words', () => {
    const inside = setting('Release delay', 'hold');
    const start = setting('Theme', 'colours, look');
    const label = setting('Look and feel');
    expect(rankSettings([inside, start, label], 'lo').map((found) => found.label)).toEqual([
      'Look and feel',
      'Theme',
    ]);
    const inLabel = setting('Accent colour');
    const startsWord = setting('Text size', 'centre, scale');
    expect(rankSettings([inLabel, startsWord], 'cen').map((found) => found.label)).toEqual([
      'Text size',
      'Accent colour',
    ]);
  });

  it('finds nothing for nothing typed', () => {
    expect(settingScore('  ', setting('Theme'))).toBe(0);
  });

  it.each(LOCALES)('finds every setting of the catalog by its own label in %s', (locale) => {
    const all = searchableSettings(createTranslator(locale).t);
    for (const entry of all) {
      expect(rankSettings(all, entry.label)).toContain(entry);
    }
  });

  it('finds the Portuguese “Áudio” for “audio” and the synonyms people type', () => {
    const pt = searchableSettings(createTranslator('pt-BR').t);
    const en = searchableSettings(createTranslator('en').t);
    const first = (all: SearchableSetting[], typed: string) => rankSettings(all, typed)[0]?.id;
    expect(first(pt, 'saida de audio')).toBe('speaker');
    expect(first(en, 'ptt')).toBe('inputMode');
    expect(first(en, 'dark mode')).toBe('followSystem');
    expect(first(en, 'font size')).toBe('textSize');
    expect(first(pt, 'tamanho da letra')).toBe('textSize');
    expect(first(en, 'qr')).toBe('linkDevice');
    expect(first(pt, 'idioma')).toBe('language');
  });

  test.prop([text])('a label always finds its own setting', (label) => {
    expect(settingScore(label, setting(label))).toBeDefined();
  });

  test.prop([settings, query, fc.constantFrom(...LETTERS, ' ')])(
    'typing one more character never widens the matches',
    (all, typed, more) => {
      const before = new Set(ids(rankSettings(all, typed)));
      expect(ids(rankSettings(all, typed + more)).every((id) => before.has(id))).toBe(true);
    },
  );

  test.prop([settings, query])('case and accents do not change the matches', (all, typed) => {
    const accented = [...typed].map((character) => ACCENTED[character] ?? character).join('');
    const found = ids(rankSettings(all, typed));
    expect(ids(rankSettings(all, typed.toUpperCase()))).toEqual(found);
    expect(ids(rankSettings(all, accented))).toEqual(found);
  });
});

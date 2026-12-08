import { describe, expect, it } from 'vitest';

import { chooseLanguage, STRINGS } from './i18n';
import type { Strings } from './i18n/strings';

describe('the page language', () => {
  it.each([
    [['pt-BR'], 'pt-BR'],
    [['pt-PT', 'en'], 'pt-BR'],
    [['PT'], 'pt-BR'],
    [['pt_BR'], 'pt-BR'],
    [['en-GB', 'pt-BR'], 'en'],
    [['de', 'pt-BR', 'en'], 'pt-BR'],
    [['de', 'fr'], 'en'],
    [[], 'en'],
  ] as const)('for %j is %s', (languages, expected) => {
    expect(chooseLanguage(languages)).toBe(expected);
  });
});

/** Every text in `strings`, functions called with a show. */
function texts(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (typeof value === 'function') {
    return texts(value({ nickname: 'Bia', serverName: 'Os Amigos' }));
  }
  return Object.values(value as object).flatMap(texts);
}

describe.each(Object.entries(STRINGS))('the %s texts', (_language, strings: Strings) => {
  it('are never empty', () => {
    for (const text of texts(strings)) {
      expect(text.trim()).not.toBe('');
    }
  });

  it('say the stream ended when who shared is not known', () => {
    expect(strings.ended(undefined).body.trim()).not.toBe('');
  });

  it('say how many watch, one apart', () => {
    expect(strings.stage.viewers(1).text).toContain('1');
    expect(strings.stage.viewers(3).text).toContain('3');
    expect(strings.stage.viewers(3).label).toContain('3');
    expect(strings.stage.viewers(1).label).not.toBe(strings.stage.viewers(3).label);
  });

  it('name who shares and where', () => {
    const show = { nickname: 'Bia', serverName: 'Os Amigos' };
    expect(strings.stage.title(show)).toContain('Bia');
    expect(strings.stage.title(show)).toContain('Os Amigos');
    expect(strings.stage.watching(show)).toContain('Bia');
    expect(strings.stage.waiting(show)).toContain('Bia');
    expect(strings.ended(show).body).toContain('Bia');
  });
});

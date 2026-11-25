import { describe, expect, it } from 'vitest';

import { isLocaleChoice, resolveLocale } from './locale';

// Matching system languages is tested with shared/locale.ts.
describe('resolveLocale', () => {
  it('follows the system unless the user chose a language', () => {
    expect(resolveLocale('system', ['pt-BR'])).toBe('pt-BR');
    expect(resolveLocale('system', ['de'])).toBe('en');
    expect(resolveLocale('en', ['pt-BR'])).toBe('en');
  });

  it('recognises saved choices', () => {
    expect(['system', 'en', 'pt-BR', 'pt', 1, null].map(isLocaleChoice)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});

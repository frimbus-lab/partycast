import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { isLocale, matchLocale, systemLocale } from './locale';

describe('matchLocale', () => {
  it('matches the language, giving every Portuguese Brazilian Portuguese', () => {
    expect(['en', 'en-US', 'EN_gb', 'pt', 'pt-BR', 'pt_PT', 'fr', ''].map(matchLocale)).toEqual([
      'en',
      'en',
      'en',
      'pt-BR',
      'pt-BR',
      'pt-BR',
      undefined,
      undefined,
    ]);
  });
});

describe('systemLocale', () => {
  it('takes the first supported preference, else English', () => {
    expect(systemLocale(['fr-FR', 'pt-BR', 'en'])).toBe('pt-BR');
    expect(systemLocale(['de'])).toBe('en');
    expect(systemLocale([])).toBe('en');
  });

  test.prop([fc.array(fc.constantFrom('de', 'fr-CA', 'ja', 'zh-Hant'))])(
    'ignores unsupported languages',
    (tags) => {
      expect(systemLocale([...tags, 'pt-PT'])).toBe('pt-BR');
    },
  );
});

describe('isLocale', () => {
  it('accepts exactly the supported locales', () => {
    expect(['en', 'pt-BR', 'pt', 'system', 1, null].map(isLocale)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });
});

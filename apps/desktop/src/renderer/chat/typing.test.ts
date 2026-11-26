import { describe, expect, it } from 'vitest';

import { createTranslator } from '../i18n/translate';
import { typingText } from './typing';

describe('typingText', () => {
  it.each([
    ['en', [], ''],
    ['en', ['Ana'], 'Ana is typing…'],
    ['en', ['Ana', 'Bruno'], 'Ana and Bruno are typing…'],
    ['en', ['Ana', 'Bruno', 'Carla'], 'Several people are typing…'],
    ['pt-BR', ['Ana'], 'Ana está digitando…'],
    ['pt-BR', ['Ana', 'Bruno'], 'Ana e Bruno estão digitando…'],
    ['pt-BR', ['Ana', 'Bruno', 'Carla', 'Diego'], 'Várias pessoas estão digitando…'],
  ] as const)('in %s, for %j', (locale, names, text) => {
    const { t } = createTranslator(locale);
    expect(typingText(t, locale, names)).toBe(text);
  });
});

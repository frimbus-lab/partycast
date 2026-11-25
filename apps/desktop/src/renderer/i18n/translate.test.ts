import { describe, expect, it } from 'vitest';

import { en } from './en';
import { ptBR } from './pt-BR';
import { createTranslator, dictionaries, LOCALES } from './translate';
import type { Dictionary, PluralForms } from './types';

type Tree = { readonly [key: string]: string | Tree };

/** Every message as [path, message], plural forms included as `path.category`. */
function messages(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${prefix}${key}`, value]] : messages(value, `${prefix}${key}.`),
  );
}

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

/** Plural messages, found by their `other` form. */
function plurals(tree: Tree, prefix = ''): [string, PluralForms][] {
  return Object.entries(tree).flatMap(([key, value]): [string, PluralForms][] => {
    if (typeof value === 'string') {
      return [];
    }
    return typeof value.other === 'string'
      ? [[`${prefix}${key}`, value as unknown as PluralForms]]
      : plurals(value, `${prefix}${key}.`);
  });
}

// `en` is the source of keys; it must also be a complete dictionary itself.
const english: Dictionary = en;

describe('dictionaries', () => {
  it('give Brazilian Portuguese exactly the English messages, with the same placeholders', () => {
    const source = new Map(
      messages(english as unknown as Tree).map(([key, text]) => [
        key.replace(/\.(one|other|many)$/, ''),
        text,
      ]),
    );
    const target = new Map(
      messages(ptBR as unknown as Tree).map(([key, text]) => [
        key.replace(/\.(one|other|many)$/, ''),
        text,
      ]),
    );
    expect([...target.keys()].sort()).toEqual([...source.keys()].sort());
    for (const [key, text] of source) {
      expect(placeholders(target.get(key) ?? ''), key).toEqual(placeholders(text));
    }
  });

  it('leave no message empty', () => {
    for (const locale of LOCALES) {
      for (const [key, text] of messages(dictionaries[locale] as unknown as Tree)) {
        expect(text.trim(), `${locale} ${key}`).not.toBe('');
      }
    }
  });

  it('have a form for every plural category each locale uses for whole numbers', () => {
    for (const locale of LOCALES) {
      const rules = new Intl.PluralRules(locale);
      const categories = new Set(Array.from({ length: 2_000 }, (_, n) => rules.select(n)));
      for (const [key, forms] of plurals(dictionaries[locale] as unknown as Tree)) {
        for (const category of categories) {
          expect(forms[category], `${locale} ${key} ${category}`).toBeDefined();
        }
      }
    }
  });
});

describe('createTranslator', () => {
  it('fills placeholders, formatting numbers for the locale', () => {
    expect(createTranslator('en').t('nickname.tooLong', { length: 1200 })).toBe(
      'Use at most 32 characters; this nickname has 1,200.',
    );
    expect(createTranslator('pt-BR').t('nickname.tooLong', { length: 1200 })).toBe(
      'Use no máximo 32 caracteres; este apelido tem 1.200.',
    );
  });

  it('chooses plural forms with Intl.PluralRules', () => {
    const en = createTranslator('en').t;
    const pt = createTranslator('pt-BR').t;
    expect([0, 1, 2].map((count) => en('shell.memberCount', { count }))).toEqual([
      '0 members',
      '1 member',
      '2 members',
    ]);
    // Portuguese treats 0 and 1 alike.
    expect([0, 1, 2].map((count) => pt('shell.memberCount', { count }))).toEqual([
      '0 membro',
      '1 membro',
      '2 membros',
    ]);
  });

  it('falls back to the other form, and keeps placeholders it has no value for', () => {
    const forms = { ...en, shell: { ...en.shell, mentions: { other: '{count} {what}' } } };
    const { t } = createTranslator('en', forms);
    expect(t('shell.mentions', { count: 1 })).toBe('1 {what}');
  });

  it('formats dates in the locale', () => {
    const seconds = Date.UTC(2026, 10, 25, 12) / 1000;
    expect(createTranslator('en').formatDate(seconds)).toBe('Nov 25, 2026');
    expect(createTranslator('pt-BR').formatDate(seconds)).toBe('25 de nov. de 2026');
  });
});

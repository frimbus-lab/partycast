// Looks up and formats messages for one locale: placeholders, plurals through
// `Intl.PluralRules`, and numbers and dates through `Intl`.

import type { Locale } from '../../shared/locale';
import { en } from './en';
import { ptBR } from './pt-BR';
import type { Dictionary, MessageKey, PluralForms, Translate } from './types';

export { LOCALES, type Locale } from '../../shared/locale';

export const dictionaries: Readonly<Record<Locale, Dictionary>> = { en, 'pt-BR': ptBR };

export interface Translator {
  readonly locale: Locale;
  readonly t: Translate;
  /** A Unix-seconds timestamp as a date, e.g. "Nov 25, 2026". */
  formatDate(seconds: number): string;
}

type Params = Readonly<Record<string, string | number>>;

export function createTranslator(locale: Locale, dictionary = dictionaries[locale]): Translator {
  const plurals = new Intl.PluralRules(locale);
  const numbers = new Intl.NumberFormat(locale);
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const format = (value: string | number) =>
    typeof value === 'number' ? numbers.format(value) : value;
  const t = ((key: MessageKey, params?: Params) => {
    const message = lookup(dictionary, key);
    const text =
      typeof message === 'string' ? message : pluralForm(message, plurals, params?.count);
    return text.replace(/\{(\w+)\}/g, (match, name: string) => {
      const value = params?.[name];
      return value === undefined ? match : format(value);
    });
  }) as Translate;
  const formatDate = (seconds: number) => {
    const date = new Date(seconds * 1000);
    return Number.isNaN(date.getTime()) ? '' : dates.format(date);
  };
  return { locale, t, formatDate };
}

function lookup(dictionary: Dictionary, key: MessageKey): string | PluralForms {
  let node: unknown = dictionary;
  for (const part of key.split('.')) {
    node = (node as Record<string, unknown>)[part];
  }
  return node as string | PluralForms;
}

function pluralForm(
  forms: PluralForms,
  rules: Intl.PluralRules,
  count: string | number | undefined,
): string {
  const category = rules.select(typeof count === 'number' ? count : 0);
  return forms[category] ?? forms.other;
}

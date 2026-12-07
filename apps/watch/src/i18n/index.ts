// The page speaks English and Brazilian Portuguese, chosen from the browser's languages.

import { en } from './en';
import { ptBr } from './pt-br';
import type { Strings } from './strings';

export type { Card, Strings } from './strings';

export type Language = 'en' | 'pt-BR';

export const STRINGS: Readonly<Record<Language, Strings>> = { en, 'pt-BR': ptBr };

/**
 * The first of the browser's languages (`navigator.languages`, most preferred first) that the
 * page speaks, by primary subtag: any Portuguese gets Brazilian Portuguese. English otherwise.
 */
export function chooseLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
    if (primary === 'pt') {
      return 'pt-BR';
    }
    if (primary === 'en') {
      return 'en';
    }
  }
  return 'en';
}

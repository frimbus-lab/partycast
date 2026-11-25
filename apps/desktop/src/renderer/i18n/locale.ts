// Which locale to show: the user's saved choice, or else the first of the system's
// preferred languages that PartyCast speaks, or else English.

import { isLocale, type Locale, systemLocale } from '../../shared/locale';

export { matchLocale, systemLocale } from '../../shared/locale';

/** A saved language choice: a locale, or `system` to follow the operating system. */
export type LocaleChoice = Locale | 'system';

export function resolveLocale(choice: LocaleChoice, preferred: readonly string[]): Locale {
  return choice === 'system' ? systemLocale(preferred) : choice;
}

export function isLocaleChoice(value: unknown): value is LocaleChoice {
  return value === 'system' || isLocale(value);
}

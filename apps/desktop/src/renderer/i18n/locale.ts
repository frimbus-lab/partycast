// Which locale to show: the user's saved choice, or else the first of the system's
// preferred languages that PartyCast speaks, or else English.

import { type Locale, type LocaleChoice, systemLocale } from '../../shared/locale';

export {
  isLocaleChoice,
  type LocaleChoice,
  matchLocale,
  systemLocale,
} from '../../shared/locale';

export function resolveLocale(choice: LocaleChoice, preferred: readonly string[]): Locale {
  return choice === 'system' ? systemLocale(preferred) : choice;
}

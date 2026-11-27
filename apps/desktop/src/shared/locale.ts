// The languages PartyCast speaks, and how a system language maps onto them. Shared by
// the renderer (its messages) and the main process (its native dialogs).

export const LOCALES = ['en', 'pt-BR'] as const;
export type Locale = (typeof LOCALES)[number];

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((locale) => locale === value);
}

/** The supported locale for one BCP 47 tag; any Portuguese gets Brazilian Portuguese. */
export function matchLocale(tag: string): Locale | undefined {
  const language = tag.toLowerCase().split(/[-_]/)[0];
  if (language === 'pt') {
    return 'pt-BR';
  }
  return LOCALES.find((locale) => locale.toLowerCase() === language);
}

/** The first of `preferred` (e.g. `navigator.languages`) that PartyCast supports. */
export function systemLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const locale = matchLocale(tag);
    if (locale) {
      return locale;
    }
  }
  return 'en';
}

/** A saved language choice: a locale, or `system` to follow the operating system. */
export type LocaleChoice = Locale | 'system';

export function isLocaleChoice(value: unknown): value is LocaleChoice {
  return value === 'system' || isLocale(value);
}

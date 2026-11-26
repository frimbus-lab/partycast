// The typing line under the composer, in the reader's language: one or two names joined
// the way the language joins a list, and "several people" beyond that.

import type { Translate } from '../i18n/types';

/** More typists than this read as "several people". */
export const MAX_TYPING_NAMES = 2;

export function typingText(t: Translate, locale: string, names: readonly string[]): string {
  if (names.length === 0) {
    return '';
  }
  if (names.length > MAX_TYPING_NAMES) {
    return t('chat.typingSeveral');
  }
  const list = new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
  return t('chat.typing', { count: names.length, names: list });
}

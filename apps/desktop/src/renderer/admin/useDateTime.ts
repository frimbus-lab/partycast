// A Unix-seconds timestamp as a date and time in the reader's locale and time zone.

import { useMemo } from 'react';

import { useI18n } from '../i18n/context';

export function useDateTime(): (seconds: number) => string {
  const { locale } = useI18n();
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
    return (seconds: number) => {
      const date = new Date(seconds * 1000);
      return Number.isNaN(date.getTime()) ? '' : format.format(date);
    };
  }, [locale]);
}

// Time tokens (`<t:unix:style>`, chat.md §6.2 rule 4) shown in the reader's locale and
// time zone, through `Intl`. Pure: the locale, the time zone and "now" come in.

import type { TimeStyle } from '@partycast/protocol';

export interface TimeContext {
  readonly locale: string;
  /** An IANA zone; `undefined` is the system's, as in the app. */
  readonly timeZone?: string | undefined;
  /** Milliseconds since the epoch, for relative times. */
  readonly now: number;
}

const STYLES: Readonly<Record<Exclude<TimeStyle, 'R'>, Intl.DateTimeFormatOptions>> = {
  t: { timeStyle: 'short' },
  T: { timeStyle: 'medium' },
  d: { dateStyle: 'short' },
  D: { dateStyle: 'long' },
  f: { dateStyle: 'long', timeStyle: 'short' },
  F: { dateStyle: 'full', timeStyle: 'short' },
};

/** Largest unit first, with its length in seconds. */
const UNITS: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
];

/** The token's text in `style`, e.g. "April 20, 2021 at 4:20 PM" or "2 months ago". */
export function formatTimeToken(unix: number, style: TimeStyle, context: TimeContext): string {
  if (style === 'R') {
    return formatRelative(unix, context);
  }
  return dateFormat(context.locale, context.timeZone, style).format(unix * 1000);
}

/** The full date and time, for a tooltip. */
export function formatFullTime(unix: number, context: TimeContext): string {
  return formatTimeToken(unix, 'F', context);
}

function formatRelative(unix: number, { locale, now }: TimeContext): string {
  const seconds = unix - Math.round(now / 1000);
  const [unit, size] = UNITS.find(([, length]) => Math.abs(seconds) >= length) ?? ['second', 1];
  return relativeFormat(locale).format(Math.trunc(seconds / size), unit);
}

// Building an `Intl` formatter costs far more than using one, and a channel formats two
// times for every message it shows on every render, so formatters are kept, one per
// locale, time zone and style: a handful in practice.
const dateFormats = new Map<string, Intl.DateTimeFormat>();
const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

function dateFormat(
  locale: string,
  timeZone: string | undefined,
  style: Exclude<TimeStyle, 'R'>,
): Intl.DateTimeFormat {
  const key = `${locale} ${timeZone ?? ''} ${style}`;
  let format = dateFormats.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(locale, { ...STYLES[style], timeZone });
    dateFormats.set(key, format);
  }
  return format;
}

function relativeFormat(locale: string): Intl.RelativeTimeFormat {
  let format = relativeFormats.get(locale);
  if (format === undefined) {
    format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    relativeFormats.set(locale, format);
  }
  return format;
}

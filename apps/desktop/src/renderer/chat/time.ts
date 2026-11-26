// Message times in the reader's locale and time zone.

import { formatTimeToken, type TimeContext } from '../markdown/time-format';
import { calendarDay } from './rows';

/** "4:20 PM", or "16:20" in Brazilian Portuguese. */
export function messageTime(unix: number, context: TimeContext): string {
  return formatTimeToken(unix, 't', context);
}

/** A day divider: "January 15, 2026". */
export function dayLabel(unix: number, context: TimeContext): string {
  return formatTimeToken(unix, 'D', context);
}

/** When the unread messages start: the time today, or the date and time before. */
export function sinceLabel(unix: number, context: TimeContext): string {
  const day = calendarDay(context.timeZone);
  const today = day(unix) === day(Math.floor(context.now / 1000));
  return formatTimeToken(unix, today ? 't' : 'f', context);
}

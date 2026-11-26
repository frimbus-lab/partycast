// What rendering a message needs from outside it: member names, who "me" is, a way to
// open links, and the clock. The chat view provides it; tests provide doubles.

import { createContext, useContext } from 'react';

import { useI18n } from '../i18n/context';
import type { TimeContext } from './time-format';

export interface Formatting {
  /** The member's current nickname, or `undefined` if the client does not know them. */
  nickname(memberId: number): string | undefined;
  /** Whether `memberId` is the signed-in member, whose mentions stand out. */
  isMe(memberId: number): boolean;
  /** Opens a link the parser produced in the system browser (never in the app). */
  openLink(url: string): void;
  /** Milliseconds since the epoch, for relative time tokens. */
  now(): number;
  /** An IANA time zone for times; `undefined` is the system's. Tests fix it. */
  readonly timeZone?: string | undefined;
}

export const FormattingContext = createContext<Formatting>({
  nickname: () => undefined,
  isMe: () => false,
  openLink: () => undefined,
  now: () => Date.now(),
});

export function useFormatting(): Formatting {
  return useContext(FormattingContext);
}

/** The reader's locale and time zone, and the time now, for formatting times. */
export function useTimeContext(): TimeContext {
  const { locale } = useI18n();
  const { now, timeZone } = useFormatting();
  return { locale, timeZone, now: now() };
}

// How a push-to-talk key, stored as `KeyboardEvent.code`, reads in the interface.

import type { Translate } from '../i18n/types';

const NAMED = [
  'Backquote',
  'Space',
  'ControlLeft',
  'ControlRight',
  'ShiftLeft',
  'ShiftRight',
  'AltLeft',
  'AltRight',
  'CapsLock',
] as const;

type Named = (typeof NAMED)[number];

const isNamed = (code: string): code is Named => (NAMED as readonly string[]).includes(code);

/** `KeyV` reads `V`, `Digit1` reads `1`, a few others have names; the rest read as is. */
export function keyLabel(t: Translate, code: string): string {
  if (isNamed(code)) {
    return t(`voice.keys.${code}`);
  }
  const match = /^(?:Key|Digit|Numpad)(.+)$/.exec(code);
  return match?.[1] ?? code;
}

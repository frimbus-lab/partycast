// The name a guest watches under. The server takes it under the nickname rules (voice.md
// §8, joining.md §2): trimmed, 1 to 32 characters, nothing that draws nothing or changes
// the direction of text, and not only emoji joiners. The page checks with the desktop
// app's implementation of those rules, which follows the shared vectors
// (docs/spec/test-vectors/names-v1.json) as the server's does, so it accepts exactly what
// the server accepts and can say why before anything is sent.

import { checkNickname, MAX_NICKNAME_LENGTH } from '../../desktop/src/shared/nickname';

/** The longest name, in characters (Unicode code points) after trimming. */
export const NAME_LIMIT = MAX_NICKNAME_LENGTH;

/**
 * Why a name is refused: nothing left after trimming, too long, a character that draws
 * nothing or changes the direction of text (controls included), or only emoji joiners.
 */
export type NameProblem = 'empty' | 'long' | 'hidden' | 'blank';

export type NameCheck =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly problem: NameProblem };

const PROBLEMS = { empty: 'empty', tooLong: 'long', invisible: 'hidden', blank: 'blank' } as const;

/** `input` trimmed, if the server would take it as a guest's name. */
export function checkName(input: string): NameCheck {
  const checked = checkNickname(input);
  return checked.ok
    ? { ok: true, name: checked.nickname }
    : { ok: false, problem: PROBLEMS[checked.problem] };
}

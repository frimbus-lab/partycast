// The name a guest watches under. The server applies the same rule and refuses a name that
// breaks it; checking here first lets the page say why before anything is sent.

/** The longest name, in characters (Unicode code points) after trimming. */
export const NAME_LIMIT = 32;

export type NameProblem = 'empty' | 'long' | 'control';

export type NameCheck =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly problem: NameProblem };

const CONTROL = /\p{Cc}/u;

/** `input` trimmed, if it is 1 to 32 characters with no control characters. */
export function checkName(input: string): NameCheck {
  const name = input.trim();
  if (name === '') {
    return { ok: false, problem: 'empty' };
  }
  if (CONTROL.test(name)) {
    return { ok: false, problem: 'control' };
  }
  if ([...name].length > NAME_LIMIT) {
    return { ok: false, problem: 'long' };
  }
  return { ok: true, name };
}

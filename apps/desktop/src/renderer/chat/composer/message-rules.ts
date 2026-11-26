// The server's message rules (docs/spec/chat.md §3, `is_valid_message` in
// apps/server/src/text.rs), checked before sending so the composer can explain a problem:
// 1 to 4000 characters (Unicode scalar values), not only whitespace, and no control
// characters other than tab and line feed. The shared vectors in
// docs/spec/test-vectors/messages-v1.json keep the two implementations equal.

import { isWhitespace } from '../../../shared/characters';

export const MAX_MESSAGE_LENGTH = 4000;
/** The counter appears this close to the limit. */
export const COUNTER_FROM = MAX_MESSAGE_LENGTH - 500;

export type MessageProblem = 'blank' | 'tooLong' | 'control';

export type MessageCheck =
  | { readonly ok: true; readonly length: number }
  | { readonly ok: false; readonly problem: MessageProblem; readonly length: number };

/** Category Cc, Rust's `char::is_control`: U+0000–U+001F and U+007F–U+009F. */
function isControl(point: number): boolean {
  return point <= 0x1f || (point >= 0x7f && point <= 0x9f);
}

export function checkMessage(content: string): MessageCheck {
  let length = 0;
  let blank = true;
  let control = false;
  for (const character of content) {
    const point = character.codePointAt(0) ?? 0;
    length += 1;
    blank &&= isWhitespace(character);
    control ||= isControl(point) && character !== '\n' && character !== '\t';
  }
  const problem: MessageProblem | undefined = blank
    ? 'blank'
    : length > MAX_MESSAGE_LENGTH
      ? 'tooLong'
      : control
        ? 'control'
        : undefined;
  return problem ? { ok: false, problem, length } : { ok: true, length };
}

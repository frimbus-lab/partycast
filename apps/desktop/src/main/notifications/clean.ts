// Text the renderer asks to show is cleaned before the system shows it: one line, no
// control characters, nothing that reorders text (a bidirectional control could make a
// notification read as something else), and bounded in length.

import { isBidiControl, isControl } from '../../shared/characters';

/** Line feed, carriage return, next line, and the line and paragraph separators. */
const LINE_BREAKS = new Set([0x0a, 0x0d, 0x85, 0x2028, 0x2029]);

function isLineBreak(character: string): boolean {
  return LINE_BREAKS.has(character.codePointAt(0) ?? -1);
}

/** `text` as one clean line of at most `max` characters, ending in "…" when cut. */
export function cleanText(text: string, max: number): string {
  const kept = [...text]
    .map((character) => (isLineBreak(character) ? ' ' : character))
    .filter((character) => !isControl(character) && !isBidiControl(character));
  const line = kept.join('').replace(/ {2,}/g, ' ').trim();
  const characters = [...line];
  return characters.length <= max ? line : `${characters.slice(0, max - 1).join('')}…`;
}

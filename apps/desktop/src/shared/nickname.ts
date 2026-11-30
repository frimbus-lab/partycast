// Client-side nickname check, mirroring docs/spec/joining.md §2 and the server's
// `normalize_name` (apps/server/src/text.rs), so the user hears about a problem before
// anything is sent. The server stays authoritative and may still answer `invalid_nickname`.
// The character sets equal those in docs/spec/test-vectors/names-v1.json, which the
// server's tests check too.

export const MAX_NICKNAME_LENGTH = 32;

export type NicknameProblem = 'empty' | 'tooLong' | 'invisible' | 'blank';

export type NicknameCheck =
  | { readonly ok: true; readonly nickname: string }
  | { readonly ok: false; readonly problem: NicknameProblem; readonly length: number };

/** Inclusive code-point ranges, as in docs/spec/test-vectors/names-v1.json. */
export type Ranges = readonly (readonly [number, number])[];

/** Unicode `White_Space`, which Rust's `str::trim` removes; JavaScript's `trim` differs. */
export const WHITE_SPACE: Ranges = [
  [0x09, 0x0d],
  [0x20, 0x20],
  [0x85, 0x85],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];

/** Controls, format and other default-ignorable characters, except the emoji joiners. */
export const INVISIBLE: Ranges = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x600, 0x605],
  [0x61c, 0x61c],
  [0x6dd, 0x6dd],
  [0x70f, 0x70f],
  [0x890, 0x891],
  [0x8e2, 0x8e2],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200c],
  [0x200e, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffb],
  [0x110bd, 0x110bd],
  [0x110cd, 0x110cd],
  [0x13430, 0x1343f],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff],
];

/** Not default-ignorable, but rendering as nothing: the Braille pattern blank. */
export const BLANK: Ranges = [[0x2800, 0x2800]];

/** The zero-width joiner and variation selectors: allowed, but not on their own. */
export const JOINERS: Ranges = [
  [0x200d, 0x200d],
  [0xfe00, 0xfe0f],
];

const within = (ranges: Ranges) => (character: string) => {
  const point = character.codePointAt(0) ?? 0;
  return ranges.some(([low, high]) => point >= low && point <= high);
};

const isSpace = within(WHITE_SPACE);
const isHidden = within([...INVISIBLE, ...BLANK]);
const isJoiner = within(JOINERS);

/** `raw` without leading and trailing `White_Space`, as code points. */
function trim(raw: string): string[] {
  const characters = [...raw];
  const start = characters.findIndex((character) => !isSpace(character));
  if (start === -1) {
    return [];
  }
  const end = characters.findLastIndex((character) => !isSpace(character));
  return characters.slice(start, end + 1);
}

export function checkNickname(raw: string): NicknameCheck {
  const characters = trim(raw);
  const length = characters.length;
  const problem: NicknameProblem | undefined =
    length === 0
      ? 'empty'
      : length > MAX_NICKNAME_LENGTH
        ? 'tooLong'
        : characters.some(isHidden)
          ? 'invisible'
          : characters.every(isJoiner)
            ? 'blank'
            : undefined;
  return problem ? { ok: false, problem, length } : { ok: true, nickname: characters.join('') };
}

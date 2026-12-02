// The link rule of the message formatting (docs/spec/chat.md §6.2, rule 5). The renderer's
// parser finds links with it, and the main process uses it again to check that a URL the
// renderer asks to open is exactly one the parser could have produced.

import { characterBefore, isAlphanumeric, isBidiControl, isWhitespace } from './characters';

/** The scheme every link starts with, compared ASCII case-insensitively. */
export const LINK_SCHEME = 'https://';

/** Characters stripped from the end of a link. */
const TRAILING = new Set('.,:;!?\'"*_~|');

/** A link can be no longer than the longest message (chat.md §3). */
export const MAX_LINK_LENGTH = 4000;

/**
 * The link that starts at index `at` of `line`, or `undefined` if none does: `https://`
 * not after a letter or digit, up to the next whitespace, `<`, `>` or bidirectional
 * control, less trailing punctuation and unmatched closing parentheses, with at least one
 * character after the scheme. Linear in the length of the link; `countWork` hears how
 * much work it did (renderer/markdown/work.ts).
 */
export function linkAt(
  line: string,
  at: number,
  countWork: (steps: number) => void = () => undefined,
): string | undefined {
  if (!hasScheme(line, at) || isAlphanumeric(characterBefore(line, at))) {
    return undefined;
  }
  let end = at + LINK_SCHEME.length;
  while (end < line.length && !endsLink(line[end] ?? '')) {
    end += 1;
  }
  // The scan, then trimLink's two counts and one backward pass, each at most this long.
  countWork(3 * (end - at));
  const url = trimLink(line.slice(at, end));
  return url.length > LINK_SCHEME.length ? url : undefined;
}

/** Whether `url` is exactly a link the parser produces from the text `url` itself. */
export function isFormattedLink(url: string): boolean {
  return url.length <= MAX_LINK_LENGTH && linkAt(url, 0) === url;
}

/** `https://` at `at`, ASCII case-insensitively: `httpſ://` (with U+017F) is not. */
function hasScheme(line: string, at: number): boolean {
  if (line.length - at < LINK_SCHEME.length) {
    return false;
  }
  for (let index = 0; index < LINK_SCHEME.length; index += 1) {
    const code = line.charCodeAt(at + index);
    const lower = code >= 0x41 && code <= 0x5a ? code + 0x20 : code;
    if (lower !== LINK_SCHEME.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

/** Each of these is a single UTF-16 unit, so scanning by unit finds them all. */
function endsLink(unit: string): boolean {
  return unit === '<' || unit === '>' || isWhitespace(unit) || isBidiControl(unit);
}

/**
 * `url` less trailing punctuation, and less each final `)` while it has more `)` than `(`.
 * One backward pass, counting the brackets once.
 */
function trimLink(url: string): string {
  let unmatched = Math.max(0, count(url, ')') - count(url, '('));
  let end = url.length;
  for (;;) {
    const last = url[end - 1];
    if (last === ')' && unmatched > 0) {
      unmatched -= 1;
    } else if (last === undefined || !TRAILING.has(last)) {
      return url.slice(0, end);
    }
    end -= 1;
  }
}

function count(text: string, character: string): number {
  let total = 0;
  for (const unit of text) {
    total += unit === character ? 1 : 0;
  }
  return total;
}

/**
 * `url` as the browser should open it, or `undefined` if it must not be opened: it must be
 * exactly a link the parser produces, parse as an `https:` URL with a host, and carry no
 * user name or password, which could disguise the host (`https://bank.example@evil.example`).
 * The result is the WHATWG serialization, so an internationalized host is in Punycode.
 */
export function openableLink(url: string): URL | undefined {
  if (!isFormattedLink(url) || !URL.canParse(url)) {
    return undefined;
  }
  const parsed = new URL(url);
  const plain = parsed.username === '' && parsed.password === '';
  return parsed.protocol === 'https:' && parsed.hostname !== '' && plain ? parsed : undefined;
}

/**
 * Whether the host of `url` is internationalized (a Punycode `xn--` label), so its text
 * may imitate another domain with look-alike characters.
 */
export function hasInternationalHost(url: URL): boolean {
  return url.hostname.split('.').some((label) => label.startsWith('xn--'));
}

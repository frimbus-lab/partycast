// One line of message content split into tokens (docs/spec/chat.md §6.2): escapes, code
// spans, mentions, time tokens and links become atoms, delimiter runs are kept for the
// emphasis pass (`emphasis.ts`), and everything else is text. A port of the reference
// parser, `crates/protocol/src/markdown/inline.rs`; every rule's syntax is ASCII, so
// indexes are UTF-16 units and non-ASCII characters are always text.

import type { MarkdownInline, TimeStyle } from '@partycast/protocol';

import { isAsciiPunctuation } from '../../shared/characters';
import { linkAt } from '../../shared/link';
import { countWork } from './work';

/** The longest mention or time token, `<t:` and 12 digits, `:R` and `>`. */
const MAX_TAG = 18;
const MAX_MENTION_DIGITS = 15;
const MAX_TIME_DIGITS = 12;
const TIME_STYLES = new Set<string>(['t', 'T', 'd', 'D', 'f', 'F', 'R']);

export type DelimiterMark = '*' | '_' | '~' | '|';

export type Token =
  | { readonly kind: 'text'; readonly text: string }
  /** A maximal run of one delimiter, at `start` up to `end`. */
  | {
      readonly kind: 'run';
      readonly mark: DelimiterMark;
      readonly start: number;
      readonly end: number;
    }
  | { readonly kind: 'atom'; readonly node: MarkdownInline };

interface Found {
  readonly token: Token;
  readonly length: number;
}

/** Splits `line`, which holds no line feed, taking the first rule that applies at each index. */
export function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  const backticks = new Backticks(line);
  let plain = 0;
  let at = 0;
  while (at < line.length) {
    countWork(1);
    const found = special(line, at, backticks);
    if (!found) {
      at += 1;
      continue;
    }
    tokens.push({ kind: 'text', text: line.slice(plain, at) }, found.token);
    at += found.length;
    plain = at;
  }
  tokens.push({ kind: 'text', text: line.slice(plain) });
  return tokens;
}

function special(line: string, at: number, backticks: Backticks): Found | undefined {
  const unit = line[at];
  switch (unit) {
    case '\\':
      return escaped(line, at);
    case '`':
      return code(line, at, backticks);
    case '<':
      return tag(line, at);
    case '*':
    case '_':
    case '~':
    case '|':
      return run(line, at, unit);
    case 'h':
    case 'H':
      return link(line, at);
    default:
      return undefined;
  }
}

/** A backslash before ASCII punctuation is that character, as text. */
function escaped(line: string, at: number): Found | undefined {
  const next = line[at + 1];
  return isAsciiPunctuation(next)
    ? { token: { kind: 'text', text: next ?? '' }, length: 2 }
    : undefined;
}

function run(line: string, at: number, mark: DelimiterMark): Found {
  const end = runEnd(line, at, mark);
  return { token: { kind: 'run', mark, start: at, end }, length: end - at };
}

function runEnd(line: string, at: number, unit: string): number {
  let end = at;
  while (line[end] === unit) {
    end += 1;
  }
  countWork(end - at);
  return end;
}

/** A run of backticks, closed by the next run of the same length; otherwise text. */
function code(line: string, at: number, backticks: Backticks): Found {
  const fence = runEnd(line, at, '`') - at;
  const close = backticks.after(fence, at);
  if (close === undefined) {
    return { token: { kind: 'text', text: line.slice(at, at + fence) }, length: fence };
  }
  let text = line.slice(at + fence, close);
  countWork(text.length);
  // One space on each side lets code begin or end with a backtick.
  if (text.startsWith(' ') && text.endsWith(' ') && !/^ +$/.test(text)) {
    text = text.slice(1, -1);
  }
  return {
    token: { kind: 'atom', node: { type: 'code', code: text } },
    length: close + fence - at,
  };
}

/**
 * The maximal runs of backticks in a line, by length, found in one pass, so finding where
 * a code span closes never rescans the line.
 */
class Backticks {
  private readonly byLength = new Map<number, { starts: number[]; passed: number }>();

  constructor(line: string) {
    let at = line.indexOf('`');
    while (at !== -1) {
      const end = runEnd(line, at, '`');
      const runs = this.byLength.get(end - at) ?? { starts: [], passed: 0 };
      runs.starts.push(at);
      this.byLength.set(end - at, runs);
      at = line.indexOf('`', end);
      countWork((at === -1 ? line.length : at) - end);
    }
  }

  /** The first run of exactly `length` backticks starting after `at`; `at` never decreases. */
  after(length: number, at: number): number | undefined {
    const runs = this.byLength.get(length);
    if (!runs) {
      return undefined;
    }
    while ((runs.starts[runs.passed] ?? Number.POSITIVE_INFINITY) <= at) {
      countWork(1);
      runs.passed += 1;
    }
    return runs.starts[runs.passed];
  }
}

/** `<@id>`, `<t:unix>` or `<t:unix:style>`. */
function tag(line: string, at: number): Found | undefined {
  countWork(MAX_TAG);
  const end = line.slice(at, at + MAX_TAG).indexOf('>');
  if (end === -1) {
    return undefined;
  }
  const node = tagNode(line.slice(at + 1, at + end));
  return node ? { token: { kind: 'atom', node }, length: end + 1 } : undefined;
}

function tagNode(inner: string): MarkdownInline | undefined {
  if (inner.startsWith('@')) {
    const digits = inner.slice(1);
    // A leading zero would give one member several spellings.
    const id = digits.startsWith('0') ? undefined : number(digits, MAX_MENTION_DIGITS);
    return id === undefined ? undefined : { type: 'mention', id };
  }
  if (!inner.startsWith('t:')) {
    return undefined;
  }
  const time = inner.slice(2);
  const colon = time.indexOf(':');
  const digits = colon === -1 ? time : time.slice(0, colon);
  const style = colon === -1 ? 'f' : time.slice(colon + 1);
  const unix = number(digits, MAX_TIME_DIGITS);
  return unix !== undefined && TIME_STYLES.has(style)
    ? { type: 'time', unix, style: style as TimeStyle }
    : undefined;
}

/** 1 to `max` ASCII digits. Up to 15 digits are exact in a double. */
function number(digits: string, max: number): number | undefined {
  return digits.length >= 1 && digits.length <= max && /^[0-9]+$/.test(digits)
    ? Number(digits)
    : undefined;
}

function link(line: string, at: number): Found | undefined {
  const url = linkAt(line, at, countWork);
  return url === undefined
    ? undefined
    : { token: { kind: 'atom', node: { type: 'link', url } }, length: url.length };
}

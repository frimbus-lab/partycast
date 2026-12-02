// Emphasis (docs/spec/chat.md §6.3): delimiter runs matched left to right with a stack of
// open runs. The stack holds at most `MAX_DEPTH` levels and a closing run looks only at
// the nearest open run of its character, so each run takes constant work. A port of
// `crates/protocol/src/markdown/emphasis.rs`.

import type { MarkdownInline } from '@partycast/protocol';

import {
  characterAt,
  characterBefore,
  isAlphanumeric,
  isWhitespace,
} from '../../shared/characters';
import type { DelimiterMark, Token } from './tokens';
import { countWork } from './work';

/** Spans nest at most this deep; deeper delimiters are literal text. */
export const MAX_DEPTH = 5;

/** An open run and the nodes after it, or (with no `mark`) the whole line. */
interface Frame {
  readonly mark: DelimiterMark | undefined;
  /** The run's characters not yet used by a closing run. */
  count: number;
  nodes: MarkdownInline[];
}

/** The inline nodes of `line`, from its tokens. */
export function spans(line: string, tokens: readonly Token[]): MarkdownInline[] {
  const stack = new Stack();
  for (const token of tokens) {
    countWork(1);
    if (token.kind === 'text') {
      pushText(stack.nodes(), token.text);
    } else if (token.kind === 'atom') {
      stack.nodes().push(token.node);
    } else {
      stack.run(line, token.mark, token.start, token.end);
    }
  }
  return stack.finish();
}

/** Appends literal text, if any, joining it to a `text` node just before it. */
export function pushText(nodes: MarkdownInline[], text: string): void {
  countWork(text.length);
  if (text === '') {
    return;
  }
  const last = nodes.at(-1);
  if (last?.type === 'text') {
    nodes[nodes.length - 1] = { type: 'text', text: last.text + text };
  } else {
    nodes.push({ type: 'text', text });
  }
}

/** `*` once, twice or three times, `_` once, `~` and `|` twice. */
function valid(mark: DelimiterMark, count: number): boolean {
  return mark === '*' ? count >= 1 && count <= 3 : count === (mark === '_' ? 1 : 2);
}

/** Levels of nesting a run adds: `***` is bold around italic. */
function levels(mark: DelimiterMark | undefined, count: number): number {
  return mark === '*' && count === 3 ? 2 : 1;
}

/** The span `count` characters of `mark` make around `children`. */
function span(mark: DelimiterMark, count: number, children: MarkdownInline[]): MarkdownInline {
  if (mark === '*' && count === 3) {
    return { type: 'bold', children: [{ type: 'italic', children }] };
  }
  if (mark === '*' && count === 2) {
    return { type: 'bold', children };
  }
  if (mark === '~') {
    return { type: 'strikethrough', children };
  }
  return mark === '|' ? { type: 'spoiler', children } : { type: 'italic', children };
}

/**
 * Whether the run at `start` up to `end` may open and may close a span. It may open if a
 * character follows that is not whitespace and, when that character is punctuation, a
 * character that is not a letter or digit precedes it; closing mirrors this. A `_` also
 * may not open after a letter or digit, nor close before one.
 */
export function flanking(line: string, mark: DelimiterMark, start: number, end: number) {
  const before = characterBefore(line, start);
  const after = characterAt(line, end);
  const space = (c: string | undefined) => c === undefined || isWhitespace(c);
  const punctuation = (c: string | undefined) => !space(c) && !isAlphanumeric(c);
  const opens =
    !space(after) &&
    (mark === '_' ? !isAlphanumeric(before) : !punctuation(after) || !isAlphanumeric(before));
  const closes =
    !space(before) &&
    (mark === '_' ? !isAlphanumeric(after) : !punctuation(before) || !isAlphanumeric(after));
  return { opens, closes };
}

class Stack {
  /** The line, then each open run, innermost last. */
  private readonly frames: Frame[] = [{ mark: undefined, count: 0, nodes: [] }];

  /** Where nodes go now: into the innermost open run. */
  nodes(): MarkdownInline[] {
    return (this.frames.at(-1) as Frame).nodes;
  }

  /** Runs still open at the end of the line are text where they were. */
  finish(): MarkdownInline[] {
    while (this.frames.length > 1) {
      this.unwind();
    }
    return this.nodes();
  }

  /** A run first closes what it can, then opens a span if it closed nothing. */
  run(line: string, mark: DelimiterMark, start: number, end: number): void {
    const count = end - start;
    const flank = flanking(line, mark, start, end);
    const opens = flank.opens && valid(mark, count);
    const closes = flank.closes && valid(mark, count);
    // A run that could do either only closes the innermost open run.
    const left = closes ? this.close(mark, count, opens) : count;
    if (left === count && opens && this.depth() + levels(mark, count) <= MAX_DEPTH) {
      this.frames.push({ mark, count, nodes: [] });
      return;
    }
    pushText(this.nodes(), mark.repeat(left));
  }

  /**
   * Closes open runs with a closing run of `count` of `mark`, returning how many of its
   * characters are left unused. With `innermost`, it closes only the innermost open run.
   */
  private close(mark: DelimiterMark, count: number, innermost: boolean): number {
    let left = count;
    while (left > 0) {
      countWork(this.frames.length);
      const index = this.frames.findLastIndex((frame) => frame.mark === mark);
      if (index === -1 || (innermost && index + 1 < this.frames.length)) {
        break;
      }
      const take = fit(left, (this.frames[index] as Frame).count);
      if (take === undefined) {
        break;
      }
      while (this.frames.length > index + 1) {
        this.unwind();
      }
      this.wrap(take);
      left -= take;
    }
    return left;
  }

  /** Ends the innermost open run with `take` of its characters; the rest stay open. */
  private wrap(take: number): void {
    const frame = this.frames.pop() as Frame;
    const node = span(frame.mark as DelimiterMark, take, frame.nodes);
    frame.count -= take;
    if (frame.count === 0) {
      this.nodes().push(node);
    } else {
      frame.nodes = [node];
      this.frames.push(frame);
    }
  }

  /** Turns the innermost open run back into text, where it was. */
  private unwind(): void {
    const frame = this.frames.pop() as Frame;
    const nodes = this.nodes();
    pushText(nodes, (frame.mark ?? '').repeat(frame.count));
    for (const node of frame.nodes) {
      countWork(1);
      if (node.type === 'text') {
        pushText(nodes, node.text);
      } else {
        nodes.push(node);
      }
    }
  }

  /** Levels of nesting the open runs make. */
  private depth(): number {
    countWork(this.frames.length);
    let total = 0;
    for (const frame of this.frames.slice(1)) {
      total += levels(frame.mark, frame.count);
    }
    return total;
  }
}

/**
 * How many characters a closing run of `left` takes from an open run of `open`: equal
 * lengths close it, `***` closes an open `*` or `**`, and `*` or `**` closes part of an
 * open `***`. Anything else closes nothing.
 */
function fit(left: number, open: number): number | undefined {
  if (left === open) {
    return left;
  }
  if (left === 3) {
    return open;
  }
  return open === 3 ? left : undefined;
}

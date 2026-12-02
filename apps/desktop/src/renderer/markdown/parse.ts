// The message formatting of docs/spec/chat.md §6: content in, the tree every client
// renders out. A port of the reference parser, `partycast_protocol::markdown`; the
// tests check it against every case of docs/spec/test-vectors/markdown-v1.json. Total
// and linear: any string parses, in time linear in its length.

import type { MarkdownBlock, MarkdownInline } from '@partycast/protocol';

import { isAsciiPunctuation } from '../../shared/characters';
import { spans } from './emphasis';
import { tokenize } from './tokens';
import { countWork } from './work';

/** Longest language name after an opening code fence. */
const MAX_LANGUAGE = 32;
const LANGUAGE = /^[A-Za-z0-9+#._-]*$/;
const FENCE = '```';

/** The blocks of `content`, in order. */
export function parseMessage(content: string): MarkdownBlock[] {
  countWork(content.length);
  const lines = content.split('\n');
  const nextClose = nextClosingLines(lines);
  const blocks: MarkdownBlock[] = [];
  const run: Run = { quoted: false, lines: [] };
  let index = 0;
  while (index < lines.length) {
    countWork(1);
    const line = lines[index] ?? '';
    const block = codeBlock(lines, index, nextClose[index]);
    if (block) {
      flush(run, blocks);
      blocks.push(block.node);
      index = block.end + 1;
      continue;
    }
    const quoted = line.startsWith('> ') ? line.slice(2) : line === '>' ? '' : undefined;
    if ((quoted !== undefined) !== run.quoted) {
      flush(run, blocks);
      run.quoted = quoted !== undefined;
    }
    run.lines.push(quoted ?? line);
    index += 1;
  }
  flush(run, blocks);
  return blocks;
}

/** The inline nodes of one line, which holds no line feed. */
export function parseLine(line: string): MarkdownInline[] {
  return spans(line, tokenize(line));
}

/** `text` with a backslash before every ASCII punctuation character, so it shows as written. */
export function escapeMarkdown(text: string): string {
  let escaped = '';
  for (const character of text) {
    escaped += isAsciiPunctuation(character) ? `\\${character}` : character;
  }
  return escaped;
}

/** Lines waiting to become a paragraph or a quote. */
interface Run {
  quoted: boolean;
  lines: string[];
}

function flush(run: Run, blocks: MarkdownBlock[]): void {
  if (run.lines.length === 0) {
    return;
  }
  const children: MarkdownInline[] = [];
  run.lines.forEach((line, number) => {
    countWork(1);
    if (number > 0) {
      children.push({ type: 'lineBreak' });
    }
    // A loop, not a spread: a line may hold more nodes than a call takes arguments.
    for (const node of parseLine(line)) {
      children.push(node);
    }
  });
  blocks.push(run.quoted ? { type: 'quote', children } : { type: 'paragraph', children });
  run.lines = [];
}

/** For each line, the next line after it that can close a code block. */
function nextClosingLines(lines: readonly string[]): (number | undefined)[] {
  const next: (number | undefined)[] = new Array(lines.length).fill(undefined);
  for (let index = lines.length - 1; index >= 1; index -= 1) {
    countWork(1);
    next[index - 1] = closes(lines[index] ?? '') ? index : next[index];
  }
  return next;
}

/**
 * The code block opening at line `index`: three backticks and an optional language name
 * (spaces or tabs around it), closed by `close`, the next line of just three backticks.
 */
function codeBlock(
  lines: readonly string[],
  index: number,
  close: number | undefined,
): { node: MarkdownBlock; end: number } | undefined {
  const line = lines[index] ?? '';
  countWork(line.length);
  if (!line.startsWith(FENCE) || close === undefined) {
    return undefined;
  }
  const language = trimBlank(line.slice(FENCE.length));
  if (language.length > MAX_LANGUAGE || !LANGUAGE.test(language)) {
    return undefined;
  }
  const code = lines.slice(index + 1, close).join('\n');
  countWork(code.length);
  const node: MarkdownBlock =
    language === '' ? { type: 'codeBlock', code } : { type: 'codeBlock', language, code };
  return { node, end: close };
}

/** Whether `line` can close a code block: three backticks, then only spaces or tabs. */
function closes(line: string): boolean {
  countWork(line.length);
  return line.slice(0, blankEnd(line)) === FENCE;
}

/** `text` without leading and trailing spaces and tabs, in one linear pass each way. */
function trimBlank(text: string): string {
  let start = 0;
  while (isBlank(text[start])) {
    start += 1;
  }
  return text.slice(start, Math.max(start, blankEnd(text)));
}

/** Where the trailing spaces and tabs of `text` begin. */
function blankEnd(text: string): number {
  let end = text.length;
  while (end > 0 && isBlank(text[end - 1])) {
    end -= 1;
  }
  return end;
}

function isBlank(unit: string | undefined): boolean {
  return unit === ' ' || unit === '\t';
}

// Message content as one line of plain text, for previews such as a reply's: formatting
// is dropped, mentions read as names, and spoilers stay hidden.

import type { MarkdownInline } from '@partycast/protocol';

import { parseMessage } from './parse';

/** Shown instead of a spoiler's text, which a preview must not reveal. */
export const HIDDEN_SPOILER = '▒▒▒▒▒';

export interface PlainNames {
  readonly mention: (memberId: number) => string;
}

export function plainText(content: string, names: PlainNames, mentions: readonly number[]): string {
  const parts: string[] = [];
  for (const block of parseMessage(content)) {
    parts.push(
      block.type === 'codeBlock' ? block.code : inlineText(block.children, names, mentions),
    );
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function inlineText(
  nodes: readonly MarkdownInline[],
  names: PlainNames,
  mentions: readonly number[],
): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return node.text;
        case 'lineBreak':
          return ' ';
        case 'code':
          return node.code;
        case 'link':
          return node.url;
        case 'mention':
          return mentions.includes(node.id) ? `@${names.mention(node.id)}` : `<@${node.id}>`;
        case 'time':
          return `<t:${node.unix}:${node.style}>`;
        case 'spoiler':
          return HIDDEN_SPOILER;
        default:
          return inlineText(node.children, names, mentions);
      }
    })
    .join('');
}

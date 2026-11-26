// A message's content as React elements: parsed with the chat.md §6 parser, then built
// node by node. Nothing is ever set as HTML.

import type { MarkdownBlock, Message } from '@partycast/protocol';
import { useMemo } from 'react';

import { InlineNodes, type InlineScope } from './InlineNodes';
import { parseMessage } from './parse';

export function MessageText({ message }: { message: Pick<Message, 'content' | 'mentions'> }) {
  const blocks = useMemo(() => parseMessage(message.content), [message.content]);
  const scope = useMemo<InlineScope>(
    () => ({ mentions: new Set(message.mentions), interactive: true }),
    [message.mentions],
  );
  return (
    <div className="md">
      {blocks.map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the blocks of one content never reorder.
        <Block key={index} block={block} scope={scope} />
      ))}
    </div>
  );
}

function Block({ block, scope }: { block: MarkdownBlock; scope: InlineScope }) {
  switch (block.type) {
    case 'paragraph':
      return (
        <p className="md-paragraph">
          <InlineNodes nodes={block.children} scope={scope} />
        </p>
      );
    case 'quote':
      return (
        <blockquote className="md-quote">
          <InlineNodes nodes={block.children} scope={scope} />
        </blockquote>
      );
    default:
      return (
        <pre className="md-pre" data-language={block.language}>
          <code>{block.code}</code>
        </pre>
      );
  }
}

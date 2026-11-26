// A fenced code block, coloured once the highlighter has its token tree (useHighlight.ts).
// The tree's spans become React elements one by one, so nothing is ever set as HTML
// (ADR 0008), and only highlight.js token classes reach `className`, so message content
// can never take on one of the app's own styles.

import { type ReactNode, useRef } from 'react';

import type { HighlightTree } from './highlight-messages';
import { useHighlight } from './useHighlight';

type TreeNodes = HighlightTree['children'];

export function CodeBlock({ code, language }: { code: string; language: string | undefined }) {
  const block = useRef<HTMLPreElement>(null);
  const { status, tree } = useHighlight(block, code, language);
  return (
    <pre ref={block} className="md-pre" data-language={language} data-highlight={status}>
      <code>{tree ? tokens(tree.children) : code}</code>
    </pre>
  );
}

/** Text as text and each token as a span with the grammar's token classes. */
function tokens(nodes: TreeNodes): ReactNode[] {
  return nodes.map((node, index) =>
    node.type === 'element' ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: a token tree never reorders.
      <span key={index} className={tokenClasses(node.properties.className)}>
        {tokens(node.children)}
      </span>
    ) : (
      // lowlight emits only spans and text, never comments or doctypes.
      'value' in node && node.value
    ),
  );
}

/** The `hljs-` classes among `className`; modifiers such as `function_` are dropped. */
function tokenClasses(className: unknown): string | undefined {
  const classes = [className].flat().filter((name) => String(name).startsWith('hljs-'));
  return classes.length > 0 ? classes.join(' ') : undefined;
}

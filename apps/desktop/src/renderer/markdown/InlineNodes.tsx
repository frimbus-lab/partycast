// React elements for the inline nodes of a message (chat.md §6.2, §6.3). Text is always
// a React text child, never markup, so no server HTML can reach the page (ADR 0008).

import type { MarkdownInline } from '@partycast/protocol';
import { type MouseEvent, useEffect, useRef, useState } from 'react';

import { openableLink } from '../../shared/link';
import { useI18n } from '../i18n/context';
import { useFormatting, useTimeContext } from './formatting';
import { formatFullTime, formatTimeToken } from './time-format';

type TimeNode = Extract<MarkdownInline, { type: 'time' }>;

export interface InlineScope {
  /** Member ids the message's `mentions` lists; other `<@id>` show as written. */
  readonly mentions: ReadonlySet<number>;
  /** False inside a hidden spoiler: nothing in it can be activated. */
  readonly interactive: boolean;
}

interface NodesProps {
  readonly nodes: readonly MarkdownInline[];
  readonly scope: InlineScope;
}

export function InlineNodes({ nodes, scope }: NodesProps) {
  return nodes.map((node, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the tree of one content never reorders.
    <InlineNode key={index} node={node} scope={scope} />
  ));
}

/** The element each emphasis span becomes. */
const EMPHASIS = { bold: 'strong', italic: 'em', strikethrough: 's' } as const;

function InlineNode({ node, scope }: { node: MarkdownInline; scope: InlineScope }) {
  switch (node.type) {
    case 'text':
      return node.text;
    case 'lineBreak':
      return <br />;
    case 'bold':
    case 'italic':
    case 'strikethrough': {
      const Element = EMPHASIS[node.type];
      return (
        <Element>
          <InlineNodes nodes={node.children} scope={scope} />
        </Element>
      );
    }
    case 'spoiler':
      // Inside a hidden spoiler, a spoiler is just text: never a button in a button.
      return scope.interactive ? (
        <Spoiler nodes={node.children} scope={scope} />
      ) : (
        <span className="spoiler-nested">
          <InlineNodes nodes={node.children} scope={scope} />
        </span>
      );
    case 'code':
      return <code className="md-code">{node.code}</code>;
    case 'link':
      return <Link url={node.url} interactive={scope.interactive} />;
    case 'mention':
      return <Mention id={node.id} mentioned={scope.mentions.has(node.id)} />;
    default:
      return <TimeToken token={node} interactive={scope.interactive} />;
  }
}

/** Hidden behind a button until activated; then shown, with focus moved onto it. */
function Spoiler({ nodes, scope }: NodesProps) {
  const { t } = useI18n();
  const [revealed, setRevealed] = useState(false);
  const shown = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (revealed) {
      shown.current?.focus();
    }
  }, [revealed]);
  if (!revealed) {
    return (
      <button
        type="button"
        className="spoiler spoiler--hidden"
        aria-expanded={false}
        aria-label={t('chat.spoiler')}
        onClick={() => setRevealed(true)}
      >
        <span className="spoiler__content" aria-hidden="true">
          <InlineNodes nodes={nodes} scope={{ ...scope, interactive: false }} />
        </span>
      </button>
    );
  }
  return (
    <span ref={shown} className="spoiler spoiler--revealed" tabIndex={-1}>
      <InlineNodes nodes={nodes} scope={scope} />
    </span>
  );
}

/**
 * An `https` link, opened in the system browser through the main process, which checks it
 * again. The window itself never navigates. Links the main process would refuse, such as
 * ones with a user name, are plain text.
 */
function Link({ url, interactive }: { url: string; interactive: boolean }) {
  const { openLink } = useFormatting();
  const target = openableLink(url);
  if (!target) {
    return url;
  }
  if (!interactive) {
    return <span className="link">{url}</span>;
  }
  const open = (event: MouseEvent) => {
    event.preventDefault();
    openLink(url);
  };
  return (
    <a className="link" href={target.href} title={target.href} onClick={open} onAuxClick={open}>
      {url}
    </a>
  );
}

function Mention({ id, mentioned }: { id: number; mentioned: boolean }) {
  const { t } = useI18n();
  const { nickname, isMe } = useFormatting();
  if (!mentioned) {
    return `<@${id}>`;
  }
  const name = nickname(id) ?? t('chat.unknownMember');
  return <span className={isMe(id) ? 'mention mention--me' : 'mention'}>@{name}</span>;
}

/** A time token; inside a hidden spoiler it has no tooltip, which would give it away. */
function TimeToken({ token, interactive }: { token: TimeNode; interactive: boolean }) {
  const context = useTimeContext();
  return (
    <time
      className="time-token"
      dateTime={new Date(token.unix * 1000).toISOString()}
      title={interactive ? formatFullTime(token.unix, context) : undefined}
    >
      {formatTimeToken(token.unix, token.style, context)}
    </time>
  );
}

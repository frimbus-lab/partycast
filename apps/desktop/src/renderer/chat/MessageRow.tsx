// One row of the message list: a day or unread divider, a message, or a message being sent.
// Messages are the articles of a feed (WAI-ARIA feed pattern; MessageList.tsx says why):
// each is focusable, one at a time is in the tab order, and its actions open from a
// toolbar on hover or focus, or a context menu (right click, the Menu key or Shift+F10).
// The first message of a group shows the author's avatar, name and time; the rest show
// their time in the gutter on hover or focus, and name the author for screen readers.

import type { Message } from '@partycast/protocol';
import { type ReactNode, type RefObject, useMemo, useRef } from 'react';

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { messageKeyOf } from '../keyboard/shortcuts';
import { useTimeContext } from '../markdown/formatting';
import { MessageText } from '../markdown/MessageText';
import { Avatar } from '../shell/Avatar';
import { presenceOf } from '../store/server-state';
import { placementBelow } from '../ui/Menu';
import { useElementEvent } from '../ui/useKeyDown';
import { MessageEditor } from './actions/MessageEditor';
import { MessageToolbar } from './actions/MessageToolbar';
import { canDelete, canEdit } from './actions/permissions';
import type { MenuTarget } from './actions/useMessageActions';
import { MessageAttachments } from './attachments/MessageAttachments';
import { MessageFlags, MessageTime, ReplyPreview } from './MessageParts';
import { localMentions } from './mentions/mention-text';
import { authorName } from './names';
import { isRetriable, type PendingMessage } from './outbox';
import { Reactions } from './reactions/Reactions';
import type { Row } from './rows';
import { dayLabel } from './time';
import { type ChatModel, useChatModel } from './useChat';

/** Where a row stands in the feed: whether it takes Tab, and its position. */
export interface FeedPlace {
  readonly tabbable: boolean;
  /** 1-based, among the feed's articles. */
  readonly position: number;
  /** How many articles the feed has, or -1 while more history may load. */
  readonly size: number;
}

export function RowItem({ row, place }: { row: Row; place: FeedPlace }) {
  switch (row.kind) {
    case 'day':
      return <DayDivider row={row} />;
    case 'unread':
      return <UnreadDivider />;
    case 'message':
      return <MessageItem message={row.message} head={row.head} place={place} />;
    case 'deleted':
      return <DeletedItem rowKey={row.key} />;
    default:
      return <PendingItem pending={row.pending} head={row.head} place={place} />;
  }
}

function DayDivider({ row }: { row: Extract<Row, { kind: 'day' }> }) {
  const timeContext = useTimeContext();
  return (
    <li className="divider" data-key={row.key} role="none">
      <span className="divider__label">{dayLabel(row.unix, timeContext)}</span>
    </li>
  );
}

function UnreadDivider() {
  const { t } = useI18n();
  return (
    <li className="divider divider--unread" data-key="unread" role="none">
      <span className="divider__label">{t('chat.newDivider')}</span>
    </li>
  );
}

/** Where a message was deleted while shown: a muted line, not an article of the feed. */
function DeletedItem({ rowKey }: { rowKey: string }) {
  const { t } = useI18n();
  return (
    <li className="message message--deleted" data-key={rowKey} role="none">
      <p className="message__content">{t('chat.deleted')}</p>
    </li>
  );
}

interface AuthorProps {
  readonly name: string;
  readonly authorId: number | undefined;
  readonly createdAt: number;
  readonly head: boolean;
  /** Prefix of the ids the article is labelled by. */
  readonly ids: string;
}

/** The avatar and name of a group's first message, or the gutter time of the others. */
function Author({ author }: { author: AuthorProps }) {
  const { state } = useChatModel();
  const { ids } = author;
  if (!author.head) {
    return (
      <>
        <MessageTime unix={author.createdAt} className="message__gutter-time" id={`${ids}-time`} />
        <span className="visually-hidden" id={`${ids}-author`}>
          {author.name}
        </span>
      </>
    );
  }
  const presence = author.authorId === undefined ? 'offline' : presenceOf(state, author.authorId);
  return (
    <>
      <Avatar
        name={author.name}
        presence={presence}
        picture={
          author.authorId === undefined ? undefined : state.members.get(author.authorId)?.avatar
        }
      />
      <p className="message__header">
        <span className="message__author" id={`${ids}-author`}>
          {author.name}
        </span>
        <MessageTime unix={author.createdAt} className="message__time" id={`${ids}-time`} />
      </p>
    </>
  );
}

interface ArticleProps {
  readonly rowKey: string;
  readonly classes: readonly string[];
  readonly place: FeedPlace;
  readonly target: MenuTarget;
}

/** A focusable article of the feed, whose context menu opens by mouse or keyboard. */
function Article({ article, children }: { article: ArticleProps; children: ReactNode }) {
  const ref = useRef<HTMLLIElement>(null);
  useArticleKeys(ref, article.target);
  const { rowKey, place } = article;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the feed (an <ol>) owns its articles directly, so each article is a list item.
    <li
      ref={ref}
      data-key={rowKey}
      role="article"
      className={article.classes.filter(Boolean).join(' ')}
      tabIndex={place.tabbable ? 0 : -1}
      aria-labelledby={`${rowKey}-author ${rowKey}-time`}
      aria-describedby={`${rowKey}-content`}
      aria-posinset={place.position}
      aria-setsize={place.size}
    >
      {children}
    </li>
  );
}

/** A message row's context menu, by mouse or keyboard, and its own keys (shortcuts.ts). */
function useArticleKeys(ref: RefObject<HTMLElement | null>, target: MenuTarget) {
  const chat = useChatModel();
  const { actions } = chat;
  useElementEvent(ref, 'contextmenu', (event) => {
    event.preventDefault();
    actions.openMenu({ target, at: { x: event.clientX, y: event.clientY }, opener: ref.current });
  });
  useElementEvent(ref, 'keydown', (event) => {
    const article = ref.current;
    if (!article || event.target !== article) {
      return;
    }
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      actions.openMenu({ target, at: placementBelow(article), opener: article });
    } else if (target.kind === 'message' && messageKey(chat, target.message, event)) {
      event.preventDefault();
    }
  });
}

/** Runs the action a key stands for on a focused message, if the member may; says if it did. */
function messageKey(chat: ChatModel, message: Message, event: KeyboardEvent): boolean {
  const me = chat.state.me;
  switch (messageKeyOf(event)) {
    case 'edit':
      if (!canEdit(me, message)) {
        return false;
      }
      chat.actions.startEdit(message.id, 'message');
      return true;
    case 'reply':
      chat.reply.start(message);
      return true;
    case 'delete':
      if (!canDelete(me, message)) {
        return false;
      }
      chat.actions.requestDelete(message, event.shiftKey);
      return true;
    case 'react':
      chat.actions.openPicker(message);
      return true;
    default:
      return false;
  }
}

interface MessageItemProps {
  readonly message: Message;
  readonly head: boolean;
  readonly place: FeedPlace;
}

function MessageItem({ message, head, place }: MessageItemProps) {
  const { t } = useI18n();
  const { state, highlighted, actions } = useChatModel();
  const me = state.me?.id;
  const key = `message-${message.id}`;
  const editing = actions.editing?.id === message.id;
  const mentioned = me !== undefined && message.mentions.includes(me);
  const classes = [
    'message',
    head ? 'message--head' : '',
    mentioned ? 'message--mention' : '',
    highlighted === message.id ? 'message--highlight' : '',
    editing ? 'message--editing' : '',
  ];
  const name = authorName(t, state, message.authorId);
  const author = { name, authorId: message.authorId, createdAt: message.createdAt, head, ids: key };
  const target = { kind: 'message', message } as const;
  return (
    <Article article={{ rowKey: key, classes, place, target }}>
      {message.replyTo === undefined ? null : <ReplyPreview id={message.replyTo} />}
      <Author author={author} />
      <MessageBody body={{ message, editing, mentioned, id: `${key}-content` }} />
      <Reactions message={message} active={place.tabbable} />
      {editing ? null : <MessageToolbar message={message} active={place.tabbable} />}
    </Article>
  );
}

interface BodyProps {
  readonly message: Message;
  readonly editing: boolean;
  /** The message mentions the reader, which a screen reader hears first. */
  readonly mentioned: boolean;
  readonly id: string;
}

/** A message's text with its flags, or the editor in its place. */
function MessageBody({ body }: { body: BodyProps }) {
  const { t } = useI18n();
  const { message, editing, mentioned, id } = body;
  return (
    <div className="message__content" id={id}>
      {mentioned ? <span className="visually-hidden">{t('chat.mentionsYou')} </span> : null}
      {editing ? <MessageEditor message={message} /> : <MessageText message={message} />}
      {editing ? null : <MessageFlags message={message} />}
      <MessageAttachments attachments={message.attachments ?? []} />
    </div>
  );
}

/**
 * A message on its way, shown as sent; one waiting for the connection says so; a failed
 * one says why and offers to retry.
 */
interface PendingItemProps {
  readonly pending: PendingMessage;
  readonly head: boolean;
  readonly place: FeedPlace;
}

function PendingItem({ pending, head, place }: PendingItemProps) {
  const { t } = useI18n();
  const { state } = useChatModel();
  const name = authorName(t, state, state.me?.id);
  const failed = pending.state === 'failed';
  const classes = ['message message--pending', head ? 'message--head' : ''];
  classes.push(failed ? 'message--failed' : '');
  const { createdAt, localId: ids } = pending;
  const author = { name, authorId: state.me?.id, createdAt, head, ids };
  const target = { kind: 'pending', pending } as const;
  return (
    <Article article={{ rowKey: pending.localId, classes, place, target }}>
      <Author author={author} />
      <div className="message__content" id={`${pending.localId}-content`}>
        <PendingText content={pending.content} />
        <MessageAttachments attachments={pending.attachments ?? []} />
      </div>
      <SendStatus pending={pending} />
    </Article>
  );
}

/** A pending message's text, its mentions resolved from the members this device knows. */
function PendingText({ content }: { content: string }) {
  const { members } = useChatModel().state;
  const message = useMemo(
    () => ({ content, mentions: localMentions(content, (id) => members.has(id)) }),
    [content, members],
  );
  return <MessageText message={message} />;
}

function SendStatus({ pending }: { pending: PendingMessage }) {
  const { t } = useI18n();
  const { outbox, state } = useChatModel();
  if (pending.state === 'queued' && state.status.state !== 'connected') {
    return <p className="message__status message__status--queued">{t('connection.queued')}</p>;
  }
  if (pending.state !== 'failed' || !pending.failure) {
    return <p className="message__status visually-hidden">{t('chat.sending')}</p>;
  }
  return (
    <p className="message__status" role="alert">
      {t('chat.notSent', { reason: failureMessage(t, pending.failure) })}{' '}
      {isRetriable(pending.failure) ? (
        <>
          <button
            type="button"
            className="text-button"
            onClick={() => outbox.retry(pending.localId)}
          >
            {t('chat.retrySend')}
          </button>{' '}
        </>
      ) : null}
      <button type="button" className="text-button" onClick={() => outbox.discard(pending.localId)}>
        {t('chat.discard')}
      </button>
    </p>
  );
}

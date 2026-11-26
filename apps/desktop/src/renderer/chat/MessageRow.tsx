// One row of the message list: a day or unread divider, a message, or a message being sent.
// The first message of a group shows the author's avatar, name and time; the rest show
// their time in the gutter on hover or focus, and name the author for screen readers.

import type { Message } from '@partycast/protocol';

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { useTimeContext } from '../markdown/formatting';
import { MessageText } from '../markdown/MessageText';
import { Avatar } from '../shell/Avatar';
import { presenceOf } from '../store/server-state';
import { MessageFlags, MessageTime, Reactions, ReplyPreview } from './MessageParts';
import { authorName } from './names';
import type { PendingMessage } from './outbox';
import type { Row } from './rows';
import { dayLabel } from './time';
import { useChatModel } from './useChat';

export function RowItem({ row }: { row: Row }) {
  switch (row.kind) {
    case 'day':
      return <DayDivider row={row} />;
    case 'unread':
      return <UnreadDivider />;
    case 'message':
      return <MessageItem message={row.message} head={row.head} />;
    default:
      return <PendingItem pending={row.pending} head={row.head} />;
  }
}

function DayDivider({ row }: { row: Extract<Row, { kind: 'day' }> }) {
  const timeContext = useTimeContext();
  return (
    <li className="divider" data-key={row.key}>
      <span className="divider__label">{dayLabel(row.unix, timeContext)}</span>
    </li>
  );
}

function UnreadDivider() {
  const { t } = useI18n();
  return (
    <li className="divider divider--unread" data-key="unread">
      <span className="divider__label">{t('chat.newDivider')}</span>
    </li>
  );
}

interface AuthorProps {
  readonly name: string;
  readonly authorId: number | undefined;
  readonly createdAt: number;
  readonly head: boolean;
}

/** The avatar and name of a group's first message, or the gutter time of the others. */
function Author({ author }: { author: AuthorProps }) {
  const { state } = useChatModel();
  if (!author.head) {
    return (
      <>
        <MessageTime unix={author.createdAt} className="message__gutter-time" />
        <span className="visually-hidden">{author.name}</span>
      </>
    );
  }
  const presence = author.authorId === undefined ? 'offline' : presenceOf(state, author.authorId);
  return (
    <>
      <Avatar name={author.name} presence={presence} />
      <p className="message__header">
        <span className="message__author">{author.name}</span>
        <MessageTime unix={author.createdAt} className="message__time" />
      </p>
    </>
  );
}

function MessageItem({ message, head }: { message: Message; head: boolean }) {
  const { t } = useI18n();
  const { state, highlighted } = useChatModel();
  const me = state.me?.id;
  const name = authorName(t, state, message.authorId);
  const classes = [
    'message',
    head ? 'message--head' : '',
    me !== undefined && message.mentions.includes(me) ? 'message--mention' : '',
    highlighted === message.id ? 'message--highlight' : '',
  ];
  return (
    <li className={classes.filter(Boolean).join(' ')} data-key={`message-${message.id}`}>
      {message.replyTo === undefined ? null : <ReplyPreview id={message.replyTo} />}
      <Author author={{ name, authorId: message.authorId, createdAt: message.createdAt, head }} />
      <div className="message__content">
        <MessageText message={message} />
        <MessageFlags message={message} />
      </div>
      <Reactions message={message} />
    </li>
  );
}

/** A message on its way, shown as sent; a failed one says why and offers to retry. */
function PendingItem({ pending, head }: { pending: PendingMessage; head: boolean }) {
  const { t } = useI18n();
  const { state } = useChatModel();
  const name = authorName(t, state, state.me?.id);
  const failed = pending.state === 'failed';
  const classes = [
    'message message--pending',
    head ? 'message--head' : '',
    failed ? 'message--failed' : '',
  ];
  return (
    <li className={classes.filter(Boolean).join(' ')} data-key={pending.localId}>
      <Author author={{ name, authorId: state.me?.id, createdAt: pending.createdAt, head }} />
      <div className="message__content">
        <MessageText message={{ content: pending.content, mentions: [] }} />
      </div>
      <SendStatus pending={pending} />
    </li>
  );
}

function SendStatus({ pending }: { pending: PendingMessage }) {
  const { t } = useI18n();
  const { outbox } = useChatModel();
  if (pending.state !== 'failed' || !pending.failure) {
    return <p className="message__status visually-hidden">{t('chat.sending')}</p>;
  }
  return (
    <p className="message__status" role="alert">
      {t('chat.notSent', { reason: failureMessage(t, pending.failure) })}{' '}
      <button type="button" className="text-button" onClick={() => outbox.retry(pending.localId)}>
        {t('chat.retrySend')}
      </button>{' '}
      <button type="button" className="text-button" onClick={() => outbox.discard(pending.localId)}>
        {t('chat.discard')}
      </button>
    </p>
  );
}

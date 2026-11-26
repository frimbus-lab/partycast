// The pieces around a message's text: its header, reply preview, flags and reactions.

import type { Message } from '@partycast/protocol';

import { useI18n } from '../i18n/context';
import { useTimeContext } from '../markdown/formatting';
import { plainText } from '../markdown/plain';
import { formatFullTime } from '../markdown/time-format';
import { authorName } from './names';
import { messageTime } from './time';
import { useChatModel } from './useChat';

/** The time a message was sent, with the full date on hover. */
export function MessageTime({
  unix,
  className,
  id,
}: {
  unix: number;
  className: string;
  id?: string;
}) {
  const context = useTimeContext();
  return (
    <time
      id={id}
      className={className}
      dateTime={new Date(unix * 1000).toISOString()}
      title={formatFullTime(unix, context)}
    >
      {messageTime(unix, context)}
    </time>
  );
}

const MISSING_REPLY = {
  deleted: 'chat.replyDeleted',
  loading: 'chat.replyLoading',
  unavailable: 'chat.replyUnavailable',
} as const;

/** The message a reply points to; activating it jumps there. */
export function ReplyPreview({ id }: { id: number }) {
  const { t } = useI18n();
  const { reference, jumpToMessage, state } = useChatModel();
  const target = reference(id);
  if (target.kind !== 'message') {
    return <p className="reply reply--missing">{t(MISSING_REPLY[target.kind])}</p>;
  }
  const name = authorName(t, state, target.message.authorId);
  const mention = (memberId: number) => authorName(t, state, memberId);
  return (
    <button
      type="button"
      className="reply"
      aria-label={t('chat.jumpToReply', { name })}
      onClick={() => jumpToMessage(id)}
    >
      <span className="reply__author">@{name}</span>
      <span className="reply__text">
        {plainText(target.message.content, { mention }, target.message.mentions)}
      </span>
    </button>
  );
}

/** "(edited)" and the silent mark, after the text. */
export function MessageFlags({ message }: { message: Message }) {
  const { t } = useI18n();
  const timeContext = useTimeContext();
  return (
    <>
      {message.editedAt === undefined ? null : (
        <span
          className="message__edited"
          title={t('chat.editedAt', {
            date: formatFullTime(message.editedAt, timeContext),
          })}
        >
          {t('chat.edited')}
        </span>
      )}
      {message.silent ? <SilentMark label={t('chat.silent')} /> : null}
    </>
  );
}

function SilentMark({ label }: { label: string }) {
  return (
    <span className="message__silent" role="img" aria-label={label} title={label}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          d="M8 2a4 4 0 0 0-4 4v2.5L2.5 11h8M12 9.5V6a4 4 0 0 0-1.2-2.8M6.5 13a1.5 1.5 0 0 0 3 0M2 2l12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

/** Reactions, read-only: each emoji with its count, marked when the reader reacted. */
export function Reactions({ message }: { message: Message }) {
  const { t } = useI18n();
  const { state } = useChatModel();
  const me = state.me?.id;
  const reactions = message.reactions.filter((reaction) => reaction.memberIds.length > 0);
  if (reactions.length === 0) {
    return null;
  }
  return (
    <ul className="reactions">
      {reactions.map(({ emoji, memberIds }) => {
        const mine = me !== undefined && memberIds.includes(me);
        const count = memberIds.length;
        const label = t(mine ? 'chat.reactionMine' : 'chat.reaction', { count, emoji });
        return (
          <li
            key={emoji}
            className={mine ? 'reaction reaction--mine' : 'reaction'}
            aria-label={label}
          >
            <span aria-hidden="true">{emoji}</span>
            <span className="reaction__count" aria-hidden="true">
              {count}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

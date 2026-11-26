// "Replying to Bruno" above the composer, with the mention toggle (on by default, sent as
// `mentionReplied`) and a way to cancel; Escape in the composer cancels too.

import { useI18n } from '../../i18n/context';
import { CloseIcon, NoPingIcon, PingIcon } from '../../ui/icons';
import { authorName } from '../names';
import { useChatModel } from '../useChat';
import { canPing } from './useComposer';

export function ReplyBar() {
  const { t } = useI18n();
  const chat = useChatModel();
  const { target } = chat.reply;
  if (!target) {
    return null;
  }
  const name = authorName(t, chat.state, target.authorId);
  return (
    <div className={target.deleted ? 'reply-bar reply-bar--deleted' : 'reply-bar'}>
      {target.deleted ? (
        <p className="reply-bar__text" role="status">
          {t('chat.replyTargetDeleted')}
        </p>
      ) : (
        <p className="reply-bar__text">
          {t('chat.replyingTo')} <strong className="reply-bar__name">{name}</strong>
        </p>
      )}
      {!target.deleted && canPing(chat, target.authorId) ? <PingToggle name={name} /> : null}
      <button
        type="button"
        className="icon-button icon-button--small"
        aria-label={t('chat.cancelReply')}
        title={t('chat.cancelReply')}
        onClick={chat.reply.cancel}
      >
        <CloseIcon />
      </button>
    </div>
  );
}

/**
 * Whether the reply mentions its author: a toggle button, pressed by default, whose icon
 * also shows the state (an at sign, struck through when off), not its colour alone.
 */
function PingToggle({ name }: { name: string }) {
  const { t } = useI18n();
  const { reply } = useChatModel();
  const ping = reply.target?.ping ?? false;
  return (
    <button
      type="button"
      className="reply-bar__ping"
      aria-pressed={ping}
      title={t('chat.pingHint', { name })}
      onClick={() => reply.setPing(!ping)}
    >
      {ping ? <PingIcon /> : <NoPingIcon />}
      {t('chat.ping')}
    </button>
  );
}

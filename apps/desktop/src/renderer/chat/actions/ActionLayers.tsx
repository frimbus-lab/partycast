// What the message actions show above the list: the open context menu, the question
// before a deletion, and a notice when the server refused a change.

import type { Message } from '@partycast/protocol';

import { useI18n } from '../../i18n/context';
import { failureMessage } from '../../i18n/failures';
import type { Translate } from '../../i18n/types';
import { plainText } from '../../markdown/plain';
import { Dialog } from '../../ui/Dialog';
import { Menu, type MenuEntry } from '../../ui/Menu';
import { returnFocus } from '../../ui/return-focus';
import { authorName } from '../names';
import { isRetriable, type PendingMessage } from '../outbox';
import { type ChatModel, useChatModel } from '../useChat';
import { messageMenuEntries } from './MessageToolbar';
import type { MenuTarget } from './useMessageActions';

export function MessageMenu() {
  const { t } = useI18n();
  const chat = useChatModel();
  const { menu } = chat.actions;
  if (!menu) {
    return null;
  }
  const close = (restore: boolean) => {
    chat.actions.closeMenu();
    if (restore) {
      returnFocus(menu.opener);
    }
  };
  const options = {
    label: t('chat.menu'),
    entries: entriesFor(t, chat, menu.target),
    at: menu.at,
    close,
  };
  return <Menu options={options} />;
}

function entriesFor(t: Translate, chat: ChatModel, target: MenuTarget): MenuEntry[] {
  return target.kind === 'message'
    ? messageMenuEntries(t, chat, target.message)
    : pendingMenuEntries(t, chat, target.pending);
}

/**
 * A message being sent offers nothing; one waiting for the connection may be discarded;
 * a failed one may be retried or discarded.
 */
function pendingMenuEntries(t: Translate, chat: ChatModel, pending: PendingMessage): MenuEntry[] {
  const discard: MenuEntry = {
    kind: 'item',
    key: 'discard',
    label: t('chat.discard'),
    danger: true,
    select: () => chat.outbox.discard(pending.localId),
  };
  if (pending.state === 'queued') {
    return [{ kind: 'heading', key: 'queued', label: t('connection.queued') }, discard];
  }
  if (pending.state !== 'failed') {
    return [{ kind: 'heading', key: 'sending', label: t('chat.sending') }];
  }
  if (!isRetriable(pending.failure)) {
    return [discard];
  }
  const retry: MenuEntry = {
    kind: 'item',
    key: 'retry',
    label: t('chat.retrySend'),
    select: () => chat.outbox.retry(pending.localId),
  };
  return [retry, discard];
}

/** Asks before deleting; says when the message is someone else's. */
export function DeleteDialog() {
  const { t } = useI18n();
  const { actions, state } = useChatModel();
  const message = actions.confirming;
  if (!message) {
    return null;
  }
  const own = message.authorId !== undefined && message.authorId === state.me?.id;
  const name = authorName(t, state, message.authorId);
  const title = own ? t('chat.deleteTitle') : t('chat.deleteOthersTitle', { name });
  const options = { label: title, alert: true, close: actions.cancelDelete, className: 'confirm' };
  return (
    <Dialog options={options}>
      <h2 className="dialog__title">{title}</h2>
      <p>{own ? t('chat.deleteBody') : t('chat.deleteOthersBody')}</p>
      <Preview message={message} />
      <p className="dialog__tip">{t('chat.deleteTip')}</p>
      <DeleteButtons />
    </Dialog>
  );
}

/** Cancel, which has focus first, and Delete. */
function DeleteButtons() {
  const { t } = useI18n();
  const { actions } = useChatModel();
  return (
    <div className="button-row dialog__buttons">
      <button
        type="button"
        className="button button--quiet"
        data-autofocus
        onClick={actions.cancelDelete}
      >
        {t('chat.cancel')}
      </button>
      <button type="button" className="button button--danger" onClick={actions.confirmDelete}>
        {t('chat.delete')}
      </button>
    </div>
  );
}

/** The message as one line, so the member sees what they are deleting. */
function Preview({ message }: { message: Message }) {
  const { t } = useI18n();
  const { state } = useChatModel();
  const mention = (memberId: number) => authorName(t, state, memberId);
  return (
    <blockquote className="confirm__preview">
      <span className="confirm__author">{authorName(t, state, message.authorId)}</span>
      <span className="confirm__text">
        {plainText(message.content, { mention }, message.mentions)}
      </span>
    </blockquote>
  );
}

const NOTICE_KEYS = {
  edit: 'chat.editFailed',
  delete: 'chat.deleteFailed',
  react: 'chat.reactFailed',
} as const;

/** Why the server refused the member's last change; it was undone. */
export function ActionNoticeBar() {
  const { t } = useI18n();
  const { actions } = useChatModel();
  const { notice } = actions;
  if (!notice) {
    return null;
  }
  return (
    <p className="action-notice" role="alert">
      {t(NOTICE_KEYS[notice.action], { reason: failureMessage(t, notice.failure) })}{' '}
      <button type="button" className="text-button" onClick={actions.dismissNotice}>
        {t('chat.dismiss')}
      </button>
    </p>
  );
}

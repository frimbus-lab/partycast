// The scrolling list of a channel's messages, with the "new messages" pill above it and
// "jump to present" below. Rows render into the DOM directly: at most `MAX_RETAINED`
// messages are ever loaded, and `content-visibility` lets the browser skip laying out
// the ones off screen (see styles/chat.css).

import { type RefObject, useEffect, useMemo, useRef } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { useTimeContext } from '../markdown/formatting';
import { RowItem } from './MessageRow';
import { sinceLabel } from './time';
import { showsUnreadPill } from './unread';
import { useChatModel } from './useChat';
import { useMarkRead } from './useMarkRead';
import { type ScrollStatus, useScrollKeeper } from './useScrollKeeper';

export function MessageList() {
  const { t } = useI18n();
  const chat = useChatModel();
  const scroller = useRef<HTMLElement>(null);
  const scroll = useListScroll(scroller);
  useLiveEnd(scroll.status);
  return (
    <div className="chat__body">
      <section
        ref={scroller}
        className="chat__scroller"
        aria-label={t('chat.messages', { name: chat.channel.name })}
        onScroll={scroll.onScroll}
      >
        <ol className="chat__rows">
          <HistoryEdge edge="start" />
          {chat.rows.map((row) => (
            <RowItem key={row.key} row={row} />
          ))}
          <HistoryEdge edge="end" />
        </ol>
      </section>
      <UnreadPill status={scroll.status} />
      <JumpToPresent status={scroll.status} />
    </div>
  );
}

/** The scroll keeper, in the chat's scroll mode, loading more history near either end. */
function useListScroll(scroller: RefObject<HTMLElement | null>) {
  const { history, rows, scrollRequest, mode, dispatch, place } = useChatModel();
  const { loadOlder, loadNewer, timeline } = history;
  return useScrollKeeper({
    scroller,
    rows,
    mode,
    dispatch,
    request: scrollRequest,
    hasNewer: timeline.hasNewer,
    place,
    nearTop: loadOlder,
    nearBottom: loadNewer,
  });
}

/**
 * Marks the channel read as messages come into view, and forgets the count of missed
 * messages once the view follows the conversation again.
 */
function useLiveEnd(status: ScrollStatus) {
  const { clock } = useServices();
  const { connection, channel, state, history, mode } = useChatModel();
  const source = useMemo(
    () => ({ connection, channelId: channel.id, clock }),
    [connection, channel.id, clock],
  );
  useMarkRead(source, {
    newestVisible: status.lastVisible,
    lastReadId: state.readStates.get(channel.id)?.lastReadId ?? 0,
  });
  const following = mode === 'following' && !history.timeline.hasNewer;
  const { clearMissed, missed } = history;
  useEffect(() => {
    if (following && missed > 0) {
      clearMissed();
    }
  }, [following, missed, clearMissed]);
}

/** The top or bottom of the loaded history: more to load, the channel's start, or a failure. */
function HistoryEdge({ edge }: { edge: 'start' | 'end' }) {
  const { t } = useI18n();
  const { history, channel } = useChatModel();
  const { timeline, load } = history;
  const more = edge === 'start' ? timeline.hasOlder : timeline.hasNewer;
  if (load.kind === 'failed' && edge === 'start') {
    return (
      <li className="chat__notice" role="alert">
        {t('chat.loadFailed', { reason: failureMessage(t, load.failure) })}{' '}
        <button type="button" className="text-button" onClick={history.reload}>
          {t('chat.retry')}
        </button>
      </li>
    );
  }
  if (more) {
    return (
      <li className="chat__notice">
        {edge === 'start' ? t('chat.loadingOlder') : t('chat.loading')}
      </li>
    );
  }
  return edge === 'start' && timeline.messages.length > 0 ? (
    <li className="chat__notice chat__notice--start">
      {t('chat.beginning', { name: channel.name })}
    </li>
  ) : null;
}

function UnreadPill({ status }: { status: ScrollStatus }) {
  const { t } = useI18n();
  const timeContext = useTimeContext();
  const { unread, dividerLoaded, jumpToUnread, state, channel } = useChatModel();
  const lastRead = state.readStates.get(channel.id)?.lastReadId ?? 0;
  const stillUnread = lastRead < (channel.lastMessageId ?? 0);
  const { dividerAbove } = status;
  const shown = showsUnreadPill({ summary: unread, stillUnread, dividerAbove, dividerLoaded });
  if (!(shown && unread)) {
    return null;
  }
  const time = sinceLabel(unread.since, timeContext);
  const count = unread.count;
  return (
    <button type="button" className="unread-pill" onClick={jumpToUnread}>
      <span>
        {unread.more
          ? t('chat.manyNewMessages', { count, time })
          : t('chat.newMessages', { count, time })}
      </span>
      <span className="unread-pill__action">{t('chat.jumpToUnread')}</span>
    </button>
  );
}

/** A round arrow to the bottom, badged with how many messages arrived meanwhile. */
function JumpToPresent({ status }: { status: ScrollStatus }) {
  const { t } = useI18n();
  const { history, jumpToPresent, mode } = useChatModel();
  // Shown once the reader leaves the newest messages, by scrolling up or by a jump.
  const away = (mode !== 'following' && !status.atBottom) || history.timeline.hasNewer;
  if (!away) {
    return null;
  }
  const label = t('chat.jumpToPresent');
  const { missed } = history;
  const count = missed > 0 ? t('chat.newBelow', { count: missed }) : undefined;
  return (
    <button
      type="button"
      className="jump-present"
      aria-label={count ? `${label}, ${count}` : label}
      title={label}
      onClick={jumpToPresent}
    >
      <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
        <path
          d="M8 2v11M3.5 8.5 8 13l4.5-4.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {count ? (
        <span className="jump-present__badge" aria-hidden="true">
          {missed > 99 ? '99+' : missed}
        </span>
      ) : null}
    </button>
  );
}

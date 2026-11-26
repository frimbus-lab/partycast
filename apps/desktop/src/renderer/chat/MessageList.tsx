// The scrolling list of a channel's messages, with the "new messages" pill above it and
// "jump to present" below. Rows render into the DOM directly: at most `MAX_RETAINED`
// messages are ever loaded, and `content-visibility` lets the browser skip laying out
// the ones off screen (see styles/chat.css).

import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { useTimeContext } from '../markdown/formatting';
import { moveFocus } from '../ui/roving';
import { useElementEvent, useKeyDown } from '../ui/useKeyDown';
import { ActionNoticeBar, DeleteDialog, MessageMenu } from './actions/ActionLayers';
import { articleKey, articleRows } from './focus';
import { type FeedPlace, RowItem } from './MessageRow';
import { ReactionPicker } from './reactions/ReactionPicker';
import type { Row } from './rows';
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
  const label = t('chat.messages', { name: chat.channel.name });
  return (
    <div className="chat__body">
      <section
        ref={scroller}
        className="chat__scroller"
        aria-label={label}
        onScroll={scroll.onScroll}
      >
        <Feed label={label} />
      </section>
      <UnreadPill status={scroll.status} />
      <JumpToPresent status={scroll.status} />
      <MessageMenu />
      <DeleteDialog />
      <ReactionPicker />
      <ActionNoticeBar />
    </div>
  );
}

/** The rows as a feed of articles between the history's two edges. */
function Feed({ label }: { label: string }) {
  const chat = useChatModel();
  const feed = useRef<HTMLOListElement>(null);
  const placeOf = useFeed(feed, chat.rows);
  return (
    <ol
      ref={feed}
      className="chat__rows"
      role="feed"
      aria-label={label}
      aria-busy={chat.history.busy}
    >
      <HistoryEdge edge="start" />
      {chat.rows.map((row) => (
        <RowItem key={row.key} row={row} place={placeOf(row.key)} />
      ))}
      <HistoryEdge edge="end" />
    </ol>
  );
}

/** Feed keys that move between articles, as the arrow key that does the same. */
const FEED_KEYS: Readonly<Record<string, string>> = {
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  PageUp: 'ArrowUp',
  PageDown: 'ArrowDown',
  Home: 'Home',
  End: 'End',
};

/**
 * The feed's roving focus: the article last focused (the newest at first) is the one in
 * the tab order, and the arrows, Page Up and Page Down, Home and End move between them.
 */
function useFeed(feed: RefObject<HTMLOListElement | null>, rows: readonly Row[]) {
  const { history } = useChatModel();
  const [active, setActive] = useState<string>();
  useElementEvent(feed, 'focusin', (event) => {
    const key = event.target instanceof HTMLElement ? articleKey(event.target) : undefined;
    if (key) {
      setActive(key);
    }
  });
  useKeyDown(feed, (event) => {
    const key = FEED_KEYS[event.key];
    const onArticle = event.target instanceof HTMLElement && articleKey(event.target) !== undefined;
    const items = feed.current ? articleRows(feed.current) : [];
    if (key && onArticle && !event.altKey && moveFocus(key, items, { orientation: 'vertical' })) {
      event.preventDefault();
    }
  });
  return useMemo(() => {
    const articles = rows.filter((row) => row.kind === 'message' || row.kind === 'pending');
    const keys = articles.map((row) => row.key);
    const tabbable = active !== undefined && keys.includes(active) ? active : keys.at(-1);
    const { hasOlder, hasNewer } = history.timeline;
    const size = hasOlder || hasNewer ? -1 : keys.length;
    const positions = new Map(keys.map((key, index) => [key, index + 1]));
    return (key: string): FeedPlace => ({
      tabbable: key === tabbable,
      position: positions.get(key) ?? 0,
      size,
    });
  }, [rows, active, history.timeline]);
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

/**
 * The top or bottom of the loaded history: more to load, the channel's start, or a
 * failure. A feed holds articles only, so these items are presentational.
 */
function HistoryEdge({ edge }: { edge: 'start' | 'end' }) {
  const { t } = useI18n();
  const { history, channel } = useChatModel();
  const { timeline, load } = history;
  const more = edge === 'start' ? timeline.hasOlder : timeline.hasNewer;
  if (load.kind === 'failed' && edge === 'start') {
    return (
      <li className="chat__notice" role="none">
        <p role="alert">
          {t('chat.loadFailed', { reason: failureMessage(t, load.failure) })}{' '}
          <button type="button" className="text-button" onClick={history.reload}>
            {t('chat.retry')}
          </button>
        </p>
      </li>
    );
  }
  if (more) {
    return (
      <li className="chat__notice" role="none">
        {edge === 'start' ? t('chat.loadingOlder') : t('chat.loading')}
      </li>
    );
  }
  return edge === 'start' && timeline.messages.length > 0 ? (
    <li className="chat__notice chat__notice--start" role="none">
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

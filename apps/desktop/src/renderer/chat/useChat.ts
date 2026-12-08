// Everything one channel's chat view shows and does. The channel's state lives in one
// object outside React (`channel-chat.ts`); this hook makes it, starts it while the view is
// mounted, and adds what is about the view: how the list scrolls, the rows, jumps and the
// actions' menus and dialogs. The view reads it through `ChatContext`, so deep rows reach
// jumps and names without passing props down.

import type { Channel } from '@partycast/protocol';
import {
  createContext,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { useServices } from '../app/services';
import type { ServerConnection } from '../store/server-connection';
import type { ServerState } from '../store/server-state';
import { type ChatActions, useChatActions } from './actions/useChatActions';
import { ChannelChat, type ChatSnapshot, opening, type Reader } from './channel-chat';
import type { PendingMessage } from './outbox';
import type { Reference } from './references';
import { buildRows, calendarDay, type Row, type RowOptions } from './rows';
import { nextMode, openingMode, type ScrollEvent, type ScrollMode } from './scroll-mode';
import { referenceIn, shownDeleted, shownTimeline } from './shown';
import type { Timeline } from './timeline';
import { type UnreadSummary, unreadSummary } from './unread';
import { useDraft } from './useDraft';
import { type OutboxModel, useOutbox } from './useOutbox';

/** How long a message jumped to stays highlighted. */
export const HIGHLIGHT_MS = 2_500;

/** A row the list should bring into view after its next render. */
export interface ScrollRequest {
  readonly key: string;
  /** Distinguishes two requests for the same row. */
  readonly serial: number;
}

/** The channel's history and how it loads, for the list. */
export interface TimelineModel
  extends Pick<ChatSnapshot, 'timeline' | 'load' | 'busy' | 'missed'>,
    Pick<
      ChannelChat,
      | 'loadOlder'
      | 'loadNewer'
      | 'jumpTo'
      | 'jumpAfter'
      | 'jumpToPresent'
      | 'reload'
      | 'clearMissed'
    > {}

export interface ChatModel extends ChatActions {
  readonly connection: ServerConnection;
  readonly channel: Channel;
  readonly state: ServerState;
  readonly history: TimelineModel;
  readonly outbox: OutboxModel;
  readonly rows: readonly Row[];
  /** The read position when the channel opened; newer messages are new. */
  readonly unreadAfter: number | undefined;
  readonly unread: UnreadSummary | undefined;
  readonly dividerLoaded: boolean;
  readonly reference: (id: number) => Reference;
  readonly highlighted: number | undefined;
  readonly scrollRequest: ScrollRequest | undefined;
  /** How the list scrolls (`scroll-mode.ts`). */
  readonly mode: ScrollMode;
  /** The message at the reader's place, which the list keeps current. */
  readonly place: RefObject<number | undefined>;
  readonly dispatch: (event: ScrollEvent) => void;
  /** Calls a listener with each realtime event of the channel, before it is applied. */
  readonly onEvent: ChannelChat['onEvent'];
  jumpToMessage(id: number): void;
  jumpToUnread(): void;
  jumpToPresent(): void;
}

export const ChatContext = createContext<ChatModel | null>(null);

export function useChatModel(): ChatModel {
  const model = useContext(ChatContext);
  if (!model) {
    throw new Error('useChatModel needs a ChatContext provider');
  }
  return model;
}

export interface ChatSource {
  readonly connection: ServerConnection;
  readonly channel: Channel;
  readonly state: ServerState;
}

export function useChat(source: ChatSource): ChatModel {
  const { connection, channel, state } = source;
  const { mode, dispatch, place, reader } = useScrollState(state, channel.id);
  const chat = useChannelChat(connection, channel.id, reader);
  const shot = useSyncExternalStore(chat.subscribe, chat.getSnapshot);
  const history = historyOf(chat, shot);
  const outbox = useOutbox(connection, channel.id);
  const draft = useDraft(connection.server.origin, channel.id);
  // Changes to messages, and the reply being written.
  const changes = useChatActions(chat, shot, draft);
  const view = useShown(source, shot, outbox.pending);
  const { unreadAfter } = shot;
  const jumps = useJumps({ history, dispatch }, unreadAfter, view.dividerLoaded);
  const base = { connection, channel, state, history, outbox, unreadAfter, place };
  return { ...base, ...changes, ...view, ...jumps, mode, dispatch, onEvent: chat.onEvent };
}

/**
 * How the list scrolls and the reader's place: the view's own state, which the channel's
 * chat reads through `reader` and sets when the channel opens.
 */
function useScrollState(state: ServerState, channelId: number) {
  const [mode, dispatch] = useReducer(nextMode, state, (now) =>
    openingMode(opening(now, channelId).unread),
  );
  const following = useRef(mode === 'following');
  following.current = mode === 'following';
  const place = useRef<number | undefined>(undefined);
  const reader = useMemo<Reader>(
    () => ({ following, place, opened: (unread) => dispatch({ type: 'open', unread }) }),
    [],
  );
  return { mode, dispatch, place, reader };
}

/** The chat of one channel on one connection, started while the view is mounted. */
function useChannelChat(
  connection: ServerConnection,
  channelId: number,
  reader: Reader,
): ChannelChat {
  const { clock, outboxes, drafts, deletedMessages, recentReaction } = useServices();
  const chat = useMemo(() => {
    const stores = { clock, outboxes, drafts, deletedMessages, recentReaction };
    return new ChannelChat({ connection, channelId, reader, ...stores });
  }, [connection, channelId, reader, clock, outboxes, drafts, deletedMessages, recentReaction]);
  useEffect(() => chat.start(), [chat]);
  return chat;
}

function historyOf(chat: ChannelChat, { timeline, load, busy, missed }: ChatSnapshot) {
  const { loadOlder, loadNewer, jumpTo, jumpAfter, jumpToPresent, reload, clearMissed } = chat;
  const paging = { loadOlder, loadNewer, jumpTo, jumpAfter, jumpToPresent, reload, clearMissed };
  return { timeline, load, busy, missed, ...paging };
}

/** The rows to show, what replies point to, and what the reader has not seen. */
function useShown(
  { connection, channel, state }: ChatSource,
  shot: ChatSnapshot,
  pending: readonly PendingMessage[],
) {
  const { clock, deletedMessages } = useServices();
  const { origin } = connection.server;
  // Messages the server said were deleted while they were loaded (`deleted.ts`).
  const confirmed = useSyncExternalStore(deletedMessages.subscribe, () =>
    deletedMessages.get(origin, channel.id),
  );
  const { timeline, overlay, references, unreadAfter } = shot;
  const me = state.me?.id;
  const loaded = shot.load.kind === 'ready';
  const shown = useMemo(
    () => shownTimeline(timeline, overlay, { me, now: Math.floor(clock.now() / 1000) }),
    [timeline, overlay, me, clock],
  );
  return useMemo(() => {
    const deleted = shownDeleted(confirmed, timeline, overlay);
    const reference = referenceIn(timeline, references, deleted);
    // Until the history has loaded, no deleted message shows.
    return { ...rowsOf(shown, pending, { unreadAfter, me, deleted, loaded }), reference };
  }, [shown, timeline, overlay, confirmed, references, pending, unreadAfter, me, loaded]);
}

function rowsOf(
  timeline: Timeline,
  pending: readonly PendingMessage[],
  options: Pick<RowOptions, 'unreadAfter' | 'me' | 'deleted' | 'loaded'>,
) {
  const { messages, hasOlder, hasNewer, after } = timeline;
  const known = { hasOlder, hasNewer, startsAfter: after, dayOf: calendarDay() };
  const rows = buildRows(messages, pending, { ...options, ...known });
  return {
    rows,
    unread: unreadSummary(timeline, options.unreadAfter, options.me),
    dividerLoaded: rows.some((row) => row.kind === 'unread'),
  };
}

interface JumpTarget {
  readonly history: TimelineModel;
  readonly dispatch: (event: ScrollEvent) => void;
}

/**
 * Jumps to a message, to the first unread message and to the present. The list's mode
 * changes as the page jumped to shows, so both reach it in one render.
 */
function useJumps({ history, dispatch }: JumpTarget, unreadAfter: number, dividerLoaded: boolean) {
  const [scrollRequest, setScrollRequest] = useState<ScrollRequest>();
  const serial = useRef(0);
  const highlight = useHighlight();
  return {
    highlighted: highlight.id,
    scrollRequest,
    jumpToMessage: (id: number) =>
      history.jumpTo(id, () => {
        dispatch({ type: 'jumpToMessage' });
        highlight.show(id);
        serial.current += 1;
        setScrollRequest({ key: `message-${id}`, serial: serial.current });
      }),
    jumpToUnread: () => {
      const landed = () => dispatch({ type: 'jumpToUnread' });
      if (dividerLoaded) {
        landed();
      } else {
        history.jumpAfter(unreadAfter, landed);
      }
    },
    jumpToPresent: () => {
      dispatch({ type: 'jumpToPresent' });
      history.clearMissed();
      history.jumpToPresent();
    },
  };
}

/** The message jumped to, highlighted for a moment. */
function useHighlight() {
  const { clock } = useServices();
  const [id, setId] = useState<number>();
  const timer = useRef<number | undefined>(undefined);
  const clear = useCallback(() => {
    if (timer.current !== undefined) {
      clock.clearTimeout(timer.current);
      timer.current = undefined;
    }
  }, [clock]);
  useEffect(() => clear, [clear]);
  return {
    id,
    show: (target: number) => {
      setId(target);
      clear();
      timer.current = clock.setTimeout(() => setId(undefined), HIGHLIGHT_MS);
    },
  };
}

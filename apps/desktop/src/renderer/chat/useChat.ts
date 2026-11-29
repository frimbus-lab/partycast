// Everything one channel's chat view shows and does, assembled from the history, the
// outbox, reply references, unread state and jumps. The view reads it through
// `ChatContext`, so deep rows reach jumps and names without passing props down.

import type { Channel, Message } from '@partycast/protocol';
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
} from 'react';

import { useServices } from '../app/services';
import type { ServerConnection } from '../store/server-connection';
import type { ServerState } from '../store/server-state';
import { applyOverlay, type Overlay } from './actions/optimistic';
import { type ChatActions, useChatActions } from './actions/useChatActions';
import type { DeletedMessage } from './deleted';
import type { PendingMessage } from './outbox';
import { buildRows, calendarDay, type Row } from './rows';
import { nextMode, openingMode, type ScrollEvent, type ScrollMode } from './scroll-mode';
import type { Timeline } from './timeline';
import { type UnreadSummary, unreadSummary } from './unread';
import { useDeleted } from './useDeleted';
import { type OutboxModel, useOutbox } from './useOutbox';
import { type Reference, useReferences } from './useReferences';
import { type TimelineModel, useTimeline } from './useTimeline';

/** How long a message jumped to stays highlighted. */
export const HIGHLIGHT_MS = 2_500;

/** A row the list should bring into view after its next render. */
export interface ScrollRequest {
  readonly key: string;
  /** Distinguishes two requests for the same row. */
  readonly serial: number;
}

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

export function useChat({ connection, channel, state }: ChatSource): ChatModel {
  const channelId = channel.id;
  const scroll = useScrollState(state, channel);
  const history = useChannelHistory({ connection, channelId }, scroll);
  const outbox = useChatOutbox(connection, channelId, history.add);
  // Changes to messages, and the reply being written.
  const changes = useChatActions(connection, channelId);
  const { overlay } = changes.actions;
  const deleted = useDeleted(connection, channelId, history.timeline, overlay);
  const replied = useReferences(connection, channelId, history.timeline);
  const reference = useDeletedReferences(replied, deleted);
  const { unreadAfter, mode, dispatch, place } = scroll;
  const timeline = useShownTimeline(history.timeline, overlay, state.me?.id);
  const loaded = history.load.kind === 'ready';
  const view = useRows({ timeline, deleted, loaded }, outbox.pending, unreadAfter, state.me?.id);
  const jumps = useJumps({ history, dispatch }, unreadAfter, view.dividerLoaded);
  const base = { connection, channel, state, history, outbox, unreadAfter, reference, place };
  return { ...base, ...changes, ...view, ...jumps, mode, dispatch };
}

/**
 * Where the channel opened, how the list scrolls, and the reader's place. The unread
 * divider stays where the channel opened while reading, and moves only to the read
 * position the channel reopens with after a resync.
 */
function useScrollState(state: ServerState, channel: Channel) {
  const [opening] = useState(() => openingOf(state, channel));
  const [unreadAfter, setUnreadAfter] = useState(opening.after);
  const [mode, dispatch] = useReducer(nextMode, opening.unread, openingMode);
  const following = useRef(mode === 'following');
  following.current = mode === 'following';
  const place = useRef<number | undefined>(undefined);
  return { unreadAfter, setUnreadAfter, mode, dispatch, following, place };
}

type ScrollState = ReturnType<typeof useScrollState>;

/** The channel's history, reopened where the scroll state says. */
function useChannelHistory(
  { connection, channelId }: { connection: ServerConnection; channelId: number },
  { following, place, setUnreadAfter, dispatch }: ScrollState,
) {
  return useTimeline(
    useMemo(
      () => ({
        connection,
        channelId,
        following,
        place,
        opening: () => reopening(connection, channelId),
        resynced: () => setUnreadAfter(readPosition(connection.getState(), channelId)),
        dispatch,
      }),
      [connection, channelId, following, place, setUnreadAfter, dispatch],
    ),
  );
}

function readPosition(state: ServerState, channelId: number): number {
  return state.readStates.get(channelId)?.lastReadId ?? 0;
}

/** The read position a channel opens at, and whether anything after it is unread. */
function openingOf(state: ServerState, channel: Channel) {
  const after = readPosition(state, channel.id);
  return { after, unread: (channel.lastMessageId ?? 0) > after };
}

/** Where to open again after a resync: at the read position, if anything is unread. */
function reopening(connection: ServerConnection, channelId: number): number | undefined {
  const state = connection.getState();
  const channel = state.channels.find((candidate) => candidate.id === channelId);
  if (!channel) {
    return undefined;
  }
  const { after, unread } = openingOf(state, channel);
  return unread ? after : undefined;
}

function useChatOutbox(
  connection: ServerConnection,
  channelId: number,
  sent: (message: Message) => void,
) {
  return useOutbox(useMemo(() => ({ connection, channelId, sent }), [connection, channelId, sent]));
}

/** The timeline with the member's pending changes applied. */
function useShownTimeline(timeline: Timeline, overlay: Overlay, me: number | undefined): Timeline {
  const { clock } = useServices();
  return useMemo(() => {
    const context = { me, now: Math.floor(clock.now() / 1000) };
    const messages = applyOverlay(timeline.messages, overlay, context);
    return messages === timeline.messages ? timeline : { ...timeline, messages };
  }, [timeline, overlay, me, clock]);
}

/** A reply to a message deleted here reads as deleted, even before the server says so. */
function useDeletedReferences(
  reference: (id: number) => Reference,
  deleted: readonly DeletedMessage[],
): (id: number) => Reference {
  return useMemo(() => {
    const ids = new Set(deleted.map(({ id }) => id));
    return (id) => (ids.has(id) ? { kind: 'deleted' } : reference(id));
  }, [reference, deleted]);
}

/** The history as shown: changes applied, and the deleted messages it had. */
interface ShownHistory {
  readonly timeline: Timeline;
  readonly deleted: readonly DeletedMessage[];
  /** The history has loaded; until then no deleted message shows. */
  readonly loaded: boolean;
}

/** The rows to show, and what the reader has not seen. */
function useRows(
  { timeline, deleted, loaded }: ShownHistory,
  pending: readonly PendingMessage[],
  unreadAfter: number,
  me: number | undefined,
) {
  return useMemo(() => {
    const { messages, hasOlder, hasNewer, after } = timeline;
    const dayOf = calendarDay();
    const known = { hasOlder, hasNewer, deleted, loaded, startsAfter: after };
    const options = { unreadAfter, me, ...known, dayOf };
    const rows = buildRows(messages, pending, options);
    return {
      rows,
      unread: unreadSummary(timeline, unreadAfter, me),
      dividerLoaded: rows.some((row) => row.kind === 'unread'),
    };
  }, [timeline, deleted, loaded, pending, unreadAfter, me]);
}

interface JumpTarget {
  readonly history: TimelineModel;
  readonly dispatch: (event: ScrollEvent) => void;
}

/** Jumps to a message, to the first unread message and to the present. */
function useJumps({ history, dispatch }: JumpTarget, unreadAfter: number, dividerLoaded: boolean) {
  const [scrollRequest, setScrollRequest] = useState<ScrollRequest>();
  const serial = useRef(0);
  const highlight = useHighlight();
  const fail = (error: unknown) => console.error('Could not jump in the history', error);
  return {
    highlighted: highlight.id,
    scrollRequest,
    jumpToMessage: (id: number) => {
      history.jumpTo(id).then((loaded) => {
        if (loaded) {
          dispatch({ type: 'jumpToMessage' });
          highlight.show(id);
          serial.current += 1;
          setScrollRequest({ key: `message-${id}`, serial: serial.current });
        }
      }, fail);
    },
    jumpToUnread: () => {
      const ready = dividerLoaded ? Promise.resolve() : history.jumpAfter(unreadAfter);
      ready.then(() => dispatch({ type: 'jumpToUnread' }), fail);
    },
    jumpToPresent: () => {
      dispatch({ type: 'jumpToPresent' });
      history.clearMissed();
      history.jumpToPresent().catch(fail);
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

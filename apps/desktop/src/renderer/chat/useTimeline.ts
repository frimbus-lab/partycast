// One channel's history as the message list shows it: the newest page on open, older and
// newer pages as the reader scrolls, jumps to a message or the first unread one, live
// events, and a fresh start after the stream resynchronised. A request that a newer
// one superseded (a jump, a resync) is dropped when it answers.

import type { Message } from '@partycast/protocol';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import type { RestResult } from '../connection/rest';
import type { ServerConnection } from '../store/server-connection';
import { applyLive, follows, LiveLog, liveEvent } from './live';
import { PageRequests } from './page-requests';
import type { ScrollEvent } from './scroll-mode';
import {
  emptyTimeline,
  findMessage,
  fromAfter,
  fromAround,
  fromLatest,
  type Timeline,
  withArrival,
  withNewer,
  withOlder,
} from './timeline';

export type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly failure: Exclude<RestResult<never>, { ok: true }> };

export interface TimelineActions {
  loadOlder(): void;
  loadNewer(): void;
  /** Loads the page around `id` unless it is loaded; resolves whether it now is. */
  jumpTo(id: number): Promise<boolean>;
  /** Loads the page after the read position `id`, where the first unread message is. */
  jumpAfter(id: number): Promise<void>;
  jumpToPresent(): Promise<void>;
  /** Opens the channel again, after a failure. */
  reload(): void;
  /**
   * Refetches after the stream started over: the newest page while following, otherwise
   * the page around the reader's place, keeping the scroll mode either way.
   */
  resync(): void;
  /** A message the member just sent, as the server created it. */
  add(message: Message): void;
  clearMissed(): void;
}

export interface TimelineModel extends TimelineActions {
  readonly timeline: Timeline;
  readonly load: LoadState;
  /** A page is loading: the first, older or newer ones, or a jump's. */
  readonly busy: boolean;
  /** Messages from others that arrived while the reader was not at the live end. */
  readonly missed: number;
}

export interface TimelineSource {
  readonly connection: ServerConnection;
  readonly channelId: number;
  /** Whether the reader is at the bottom, where arrivals keep the view at the live end. */
  readonly following: RefObject<boolean>;
  /** The read position to open after, when something is unread; the newest page otherwise. */
  readonly opening: () => number | undefined;
  /** Told how the channel (re)opened, so the list scrolls to match. */
  readonly dispatch: (event: ScrollEvent) => void;
  /** The message at the reader's place, kept by the list. */
  readonly place: RefObject<number | undefined>;
  /** Told when the stream started over, before the timeline is refetched. */
  readonly resynced: () => void;
}

type Change = (timeline: Timeline) => Timeline;

export function useTimeline(source: TimelineSource): TimelineModel {
  const [timeline, setTimeline] = useState<Timeline>(emptyTimeline);
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [missed, setMissed] = useState(0);
  const [loading, setLoading] = useState(0);
  const latest = useRef(timeline);
  latest.current = timeline;
  const log = useMemo(() => new LiveLog(), []);
  const actions = useMemo(
    () => timelineActions({ source, latest, setTimeline, setLoad, setMissed, setLoading, log }),
    [source, log],
  );
  useLiveEvents(source, log, { setTimeline, setMissed });
  useEffect(() => source.connection.onResync(actions.resync), [source.connection, actions]);
  useEffect(() => actions.reload(), [actions]);
  const busy = loading > 0;
  return useMemo(
    () => ({ timeline, load, missed, busy, ...actions }),
    [timeline, load, missed, busy, actions],
  );
}

export interface ActionContext {
  readonly source: TimelineSource;
  readonly latest: RefObject<Timeline>;
  readonly setTimeline: (change: Change) => void;
  readonly setLoad: (load: LoadState) => void;
  readonly setMissed: (missed: number) => void;
  /** Counts the page requests out. */
  readonly setLoading: (change: (count: number) => number) => void;
  readonly log: LiveLog;
}

function timelineActions(context: ActionContext): TimelineActions {
  const pages = new PageRequests(context);
  return {
    ...pagingActions(context.latest, pages),
    ...jumpActions(context, pages),
    add: (message) => context.setTimeline((now) => withArrival(now, message, true)),
    clearMissed: () => context.setMissed(0),
  };
}

/** Older and newer pages as the reader scrolls toward either end. */
function pagingActions(latest: RefObject<Timeline>, pages: PageRequests) {
  return {
    loadOlder: () => {
      const { messages, hasOlder } = latest.current;
      if (hasOlder && messages[0]) {
        pages.extend({ kind: 'before', id: messages[0].id }, withOlder);
      }
    },
    loadNewer: () => {
      const { messages, hasNewer } = latest.current;
      const newest = messages.at(-1);
      if (hasNewer && newest) {
        pages.extend({ kind: 'after', id: newest.id }, withNewer);
      }
    },
  };
}

/** Requests that replace the timeline: a jump, or a fresh start. */
function jumpActions({ source, latest, setLoad }: ActionContext, pages: PageRequests) {
  const newestId = () =>
    source.connection.getState().channels.find((channel) => channel.id === source.channelId)
      ?.lastMessageId;
  return {
    jumpTo: async (id: number) =>
      findMessage(latest.current, id) !== undefined ||
      Array.isArray(
        await pages.replace({ kind: 'around', id }, (page) => fromAround(page, newestId())),
      ),
    jumpAfter: (id: number) => openAfter(pages, id).then(() => undefined),
    jumpToPresent: async () => {
      if (latest.current.hasNewer) {
        await pages.replace({ kind: 'latest' }, fromLatest);
      }
    },
    resync: () => resyncAround(source, pages, newestId),
    reload: () => {
      setLoad({ kind: 'loading' });
      const after = source.opening();
      source.dispatch({ type: 'open', unread: after !== undefined });
      const opened = after === undefined ? openLatest(pages) : openAfter(pages, after);
      opened.then((unread) => {
        if (!unread) {
          source.dispatch({ type: 'open', unread: false });
        }
      }, reportFailure);
    },
  };
}

/** The resync of `TimelineActions`: around the reader's place, or the newest page. */
function resyncAround(
  source: TimelineSource,
  pages: PageRequests,
  newestId: () => number | undefined,
) {
  source.resynced();
  const place = source.place.current;
  if (source.following.current || place === undefined) {
    openLatest(pages).catch(reportFailure);
    return;
  }
  pages
    .replace({ kind: 'around', id: place }, (page) => fromAround(page, newestId()))
    // The message at the reader's place was deleted meanwhile: start at the present.
    .then((page) => (page === null ? openLatest(pages) : undefined))
    .catch(reportFailure);
}

function openLatest(pages: PageRequests): Promise<boolean> {
  return pages.replace({ kind: 'latest' }, fromLatest).then(() => false);
}

/**
 * The page after the read position `id`. When it is empty (the unread messages were
 * deleted meanwhile), the newest page instead; resolves whether anything was unread.
 */
async function openAfter(pages: PageRequests, id: number): Promise<boolean> {
  const page = await pages.replace({ kind: 'after', id }, (value) =>
    value.length > 0 ? fromAfter(value, id) : undefined,
  );
  if (page?.length === 0) {
    await openLatest(pages);
    return false;
  }
  return true;
}

/** `messageCreated`, `messageUpdated` and `messageDeleted` for this channel. */
function useLiveEvents(
  source: TimelineSource,
  log: LiveLog,
  setters: {
    setTimeline: (change: Change) => void;
    setMissed: (change: (n: number) => number) => void;
  },
) {
  const { connection, channelId } = source;
  const { setTimeline, setMissed } = setters;
  useEffect(
    () =>
      connection.onFrame((frame) => {
        const event = liveEvent(frame, channelId);
        if (!event) {
          return;
        }
        log.record(event);
        const follow = follows(source, event);
        if (event.kind === 'created' && !follow) {
          setMissed((missed) => missed + 1);
        }
        setTimeline((now) => applyLive(now, event, follow));
      }),
    [connection, channelId, source, log, setTimeline, setMissed],
  );
}

function reportFailure(error: unknown): void {
  console.error('Could not load messages', error);
}

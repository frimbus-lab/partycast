// One open channel's chat, outside React: the loaded history and how it loads, what the
// reader missed, the messages replies point to, and the member's changes to messages that
// are still on their way. It hears the connection's frames in one place (`heard`) and
// its resyncs in another (`resync`), and publishes its state as an immutable snapshot
// for `useSyncExternalStore`.
//
// How the list scrolls and where the reader is belong to the view; the chat reads them
// through `Reader`. The app-wide stores (outboxes, drafts, deleted messages) stay where
// they are: the chat tells them what the channel's events mean for them.
//
// `useChat` makes one for a connection and a channel, and starts it while the view is
// mounted. Stopped, it hears nothing, ignores the answers still to come and changes no
// more; it can start again, as React's StrictMode makes it.

import type { Message, ServerFrame } from '@partycast/protocol';

import { Listeners } from '../app/listeners';
import type { Clock } from '../connection/ports';
import type { ServerConnection } from '../store/server-connection';
import type { ServerState } from '../store/server-state';
import { deleteMessage, editMessage, setReaction } from './actions/message-api';
import { type Change, emptyOverlay, type Overlay, observed, reacted } from './actions/optimistic';
import { type Failure, PendingChanges } from './actions/pending-changes';
import type { DeletedMessages } from './deleted';
import type { DraftStore } from './drafts';
import { applyLive, follows, type LiveEvent, liveEvent } from './live';
import type { OutboxRegistry } from './outboxes';
import { type LoadState, PageRequests } from './page-requests';
import type { RecentReaction } from './reactions/recent';
import { type Known, noReferences, References } from './references';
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

/** A change the server refused, shown until dismissed or replaced. */
export interface ActionNotice {
  readonly action: Change['kind'];
  readonly failure: Failure;
}

export interface ChatSnapshot {
  /** The loaded history, as the server has it. */
  readonly timeline: Timeline;
  readonly load: LoadState;
  /** A page is loading: the first, older or newer ones, or a jump's. */
  readonly busy: boolean;
  /** Messages from others that arrived while the reader was not at the live end. */
  readonly missed: number;
  /**
   * The read position when the channel opened; newer messages are new. It stays there
   * while reading, and moves only to the position the channel reopens with after a resync.
   */
  readonly unreadAfter: number;
  /** The member's changes to messages that the server has not reflected yet. */
  readonly overlay: Overlay;
  readonly notice: ActionNotice | undefined;
  /** What is known of the messages replied to that are not loaded. */
  readonly references: Known;
}

/** The view's side of the channel, read when an event or an answer needs it. */
export interface Reader {
  /** Whether the reader is at the bottom, where arrivals keep the view at the live end. */
  readonly following: { readonly current: boolean };
  /** The message at the reader's place, kept by the list. */
  readonly place: { readonly current: number | undefined };
  /** Told how the channel (re)opened, so the list scrolls to match. */
  opened(unread: boolean): void;
}

export interface ChannelSource {
  readonly connection: ServerConnection;
  readonly channelId: number;
  readonly reader: Reader;
  readonly clock: Clock;
  readonly outboxes: OutboxRegistry;
  readonly drafts: DraftStore;
  readonly deletedMessages: DeletedMessages;
  readonly recentReaction: RecentReaction;
}

/** The read position a channel opens at, and whether anything after it is unread. */
export function opening(state: ServerState, channelId: number) {
  const after = state.readStates.get(channelId)?.lastReadId ?? 0;
  return { after, unread: (newestId(state, channelId) ?? 0) > after };
}

function newestId(state: ServerState, channelId: number): number | undefined {
  return state.channels.find((channel) => channel.id === channelId)?.lastMessageId;
}

export class ChannelChat {
  private snapshot: ChatSnapshot;
  private started = false;
  private readonly listeners = new Listeners();
  private readonly events = new Listeners<[LiveEvent]>();
  private readonly pages: PageRequests;
  private readonly references: References;
  private readonly changes: PendingChanges;

  constructor(private readonly source: ChannelSource) {
    const { connection, channelId, reader, clock } = source;
    this.snapshot = {
      timeline: emptyTimeline,
      load: { kind: 'loading' },
      busy: false,
      missed: 0,
      unreadAfter: opening(connection.getState(), channelId).after,
      overlay: emptyOverlay,
      notice: undefined,
      references: noReferences,
    };
    this.pages = new PageRequests({
      connection,
      channelId,
      following: reader.following,
      timeline: () => this.snapshot.timeline,
      show: (timeline) => this.set({ timeline, load: { kind: 'ready' } }),
      failed: (failure) => this.set({ load: { kind: 'failed', failure } }),
      busy: (busy) => this.set({ busy }),
    });
    this.references = new References(source, (change) =>
      this.set({ references: change(this.snapshot.references) }),
    );
    this.changes = new PendingChanges(clock, {
      change: (change) => this.set({ overlay: change(this.snapshot.overlay) }),
      refused: ({ kind }, failure) => this.set({ notice: { action: kind, failure } }),
    });
  }

  readonly subscribe = this.listeners.add;

  /** The same snapshot until something changes. */
  readonly getSnapshot = (): ChatSnapshot => this.snapshot;

  /** Calls `listener` with each realtime event of the channel, before it is applied. */
  readonly onEvent = this.events.add;

  /** Hears the connection and opens the channel; the function returned stops it. */
  start(): () => void {
    const { connection, outboxes } = this.source;
    this.started = true;
    const stops = [
      connection.onFrame((frame) => this.heard(frame)),
      connection.onResync(() => this.resync()),
      outboxes.for(connection).onSent((message) => this.sent(message)),
    ];
    this.reload();
    return () => {
      for (const stop of stops) {
        stop();
      }
      this.pages.supersede();
      this.changes.stop();
      this.started = false;
    };
  }

  readonly loadOlder = (): void => {
    const { messages, hasOlder } = this.snapshot.timeline;
    if (hasOlder && messages[0]) {
      this.pages.extend({ kind: 'before', id: messages[0].id }, withOlder);
    }
  };

  readonly loadNewer = (): void => {
    const { messages, hasNewer } = this.snapshot.timeline;
    const newest = messages.at(-1);
    if (hasNewer && newest) {
      this.pages.extend({ kind: 'after', id: newest.id }, withNewer);
    }
  };

  /**
   * Loads the page around `id` unless it is loaded. `shown` is called as the message
   * shows, in the same turn, so the view changes in the render that shows it.
   */
  readonly jumpTo = (id: number, shown: () => void): void => {
    if (findMessage(this.snapshot.timeline, id)) {
      shown();
    } else {
      this.openAround(id, shown).catch(reportFailure);
    }
  };

  /**
   * Loads the page after the read position `id`, where the first unread message is.
   * `landed` is called as it shows, like `shown` above, or once the request has ended
   * when nothing could be shown.
   */
  readonly jumpAfter = (id: number, landed: () => void): void => {
    let told = false;
    const tell = () => {
      if (!told && this.started) {
        told = true;
        landed();
      }
    };
    this.openAfter(id, tell).then(tell, reportFailure);
  };

  readonly jumpToPresent = (): void => {
    if (this.snapshot.timeline.hasNewer) {
      this.openLatest().catch(reportFailure);
    }
  };

  /**
   * Opens the channel, at first and again after a failure: after the read position when
   * something is unread, at the newest page otherwise.
   */
  readonly reload = (): void => {
    const { connection, channelId } = this.source;
    this.set({ load: { kind: 'loading' } });
    const { after, unread } = opening(connection.getState(), channelId);
    this.opened(unread);
    const loaded = unread ? this.openAfter(after) : this.openLatest();
    loaded.then((found) => {
      if (!found) {
        this.opened(false);
      }
    }, reportFailure);
  };

  readonly clearMissed = (): void => this.set({ missed: 0 });

  /** Changes the text of `message`: shown at once, and undone with a notice if refused. */
  readonly edit = (message: Message, content: string): void => {
    const { rest } = this.source.connection;
    const request = () => editMessage(rest, message.id, content);
    this.changes.run(message.id, { kind: 'edit', content }, request);
  };

  /** Deletes `message`, in the same way. */
  readonly remove = (message: Message): void => {
    const { rest } = this.source.connection;
    this.changes.run(message.id, { kind: 'delete' }, () => deleteMessage(rest, message.id));
  };

  /** Adds the member's `emoji` to `message` as shown, or removes it if they reacted with it. */
  readonly react = (message: Message, emoji: string): void => {
    const { connection, recentReaction } = this.source;
    const me = connection.getState().me?.id;
    if (me === undefined) {
      return;
    }
    const add = !reacted(message, emoji, me);
    // The quick reaction becomes this one once the server has accepted it.
    const request = () =>
      setReaction(connection.rest, message.id, emoji, add).then((result) => {
        if (result.ok && add) {
          recentReaction.used(emoji);
        }
        return result;
      });
    this.changes.run(message.id, { kind: 'react', emoji, add }, request);
  };

  readonly dismissNotice = (): void => this.set({ notice: undefined });

  /** Every frame arrives here: each part hears the channel's event, and the state changes once. */
  private heard(frame: ServerFrame): void {
    const { connection, channelId, reader } = this.source;
    const event = liveEvent(frame, channelId);
    if (!event) {
      return;
    }
    this.events.emit(event);
    this.pages.log.record(event);
    if (event.kind === 'deleted') {
      this.deleted(event.id);
    }
    const { timeline, missed, overlay, references } = this.snapshot;
    const follow = follows({ connection, following: reader.following }, event);
    this.set({
      timeline: applyLive(timeline, event, follow),
      missed: event.kind === 'created' && !follow ? missed + 1 : missed,
      overlay: observed(overlay, event, connection.getState().me?.id),
      references: this.references.heard(references, event),
    });
  }

  /**
   * What a deletion means outside the channel's own state, before the message leaves the
   * timeline: a loaded message leaves a placeholder (`deleted.ts`), and a reply being
   * written to it is flagged, to be sent without it.
   */
  private deleted(id: number): void {
    const { connection, channelId, drafts, deletedMessages } = this.source;
    const { origin } = connection.server;
    const message = findMessage(this.snapshot.timeline, id);
    if (message) {
      deletedMessages.add(origin, channelId, { id, createdAt: message.createdAt });
    }
    const draft = drafts.get(origin, channelId);
    if (draft.reply?.messageId === id) {
      drafts.save(origin, channelId, { ...draft, reply: { ...draft.reply, deleted: true } });
    }
  }

  /** A message the member just sent, as the server created it. */
  private sent(message: Message): void {
    if (message.channelId === this.source.channelId) {
      this.set({ timeline: withArrival(this.snapshot.timeline, message, true) });
    }
  }

  /**
   * After the stream started over: the divider moves to the read position the channel
   * reopens with, what replies point to is forgotten, and the history is refetched, the
   * newest page while following, otherwise the page around the reader's place. The
   * scroll mode stays either way.
   */
  private resync(): void {
    const { connection, channelId, reader } = this.source;
    this.references.forget();
    const unreadAfter = opening(connection.getState(), channelId).after;
    this.set({ unreadAfter, references: noReferences });
    const place = reader.place.current;
    if (reader.following.current || place === undefined) {
      this.openLatest().catch(reportFailure);
      return;
    }
    this.openAround(place)
      // The message at the reader's place was deleted meanwhile: start at the present.
      .then((page) => (page === null ? this.openLatest() : undefined))
      .catch(reportFailure);
  }

  private openLatest(shown?: () => void): Promise<boolean> {
    return this.pages.replace({ kind: 'latest' }, fromLatest, shown).then(() => false);
  }

  private openAround(id: number, shown?: () => void): Promise<Message[] | null | undefined> {
    const { connection, channelId } = this.source;
    const build = (page: Message[]) => fromAround(page, newestId(connection.getState(), channelId));
    return this.pages.replace({ kind: 'around', id }, build, shown);
  }

  /**
   * The page after the read position `id`. When it is empty (the unread messages were
   * deleted meanwhile), the newest page instead; resolves whether anything was unread.
   */
  private async openAfter(id: number, shown?: () => void): Promise<boolean> {
    const build = (page: Message[]) => (page.length > 0 ? fromAfter(page, id) : undefined);
    const page = await this.pages.replace({ kind: 'after', id }, build, shown);
    if (page?.length === 0) {
      await this.openLatest(shown);
      return false;
    }
    return true;
  }

  private opened(unread: boolean): void {
    if (this.started) {
      this.source.reader.opened(unread);
    }
  }

  /**
   * Changes the state and tells the listeners, unless nothing changed. A new timeline may
   * reply to messages not asked for yet.
   */
  private set(patch: Partial<ChatSnapshot>): void {
    const before = this.snapshot;
    const keys = Object.keys(patch) as (keyof ChatSnapshot)[];
    if (!this.started || keys.every((key) => patch[key] === before[key])) {
      return;
    }
    this.snapshot = { ...before, ...patch };
    if (this.snapshot.timeline !== before.timeline) {
      this.references.fetch(this.snapshot.timeline);
    }
    this.listeners.emit();
  }
}

function reportFailure(error: unknown): void {
  console.error('Could not load messages', error);
}

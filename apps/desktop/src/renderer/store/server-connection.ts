// One joined server: its session, REST client, realtime connection and state store.
// After a `ready` that did not resume, it refetches over HTTP and replays the events
// that arrived meanwhile, so nothing is lost or applied out of order. Server data is
// untrusted: anything that cannot be applied stops the connection with `unexpected`
// rather than leaving a half-updated store. React reads the state through
// `useSyncExternalStore`.

import type { ClientStatus, ServerFrame } from '@partycast/protocol';

import type { ServerSummary } from '../../shared/servers';
import type { ConnectionPorts, TimerHandle } from '../connection/ports';
import { isTransient, RealtimeClient, type RealtimeStatus } from '../connection/realtime';
import { RestClient } from '../connection/rest';
import { SessionKeeper, type Token } from '../connection/session';
import {
  applyCounts,
  applyFrame,
  applySnapshot,
  deletionChangesCounts,
  initialState,
  nextTypingExpiry,
  pruneTyping,
  type ServerState,
  withStatus,
} from './server-state';
import { fetchCounts, fetchSnapshot } from './snapshot';

type Listener = () => void;

/** How an event reached the client. */
export interface FrameOrigin {
  /**
   * A resumed stream replays the events missed while disconnected, up to the new
   * `ready.cursor` (realtime.md §2): they are news from the past, not happening now.
   */
  readonly replayed: boolean;
}

export type FrameListener = (frame: ServerFrame, origin: FrameOrigin) => void;

export class ServerConnection {
  readonly rest: RestClient;
  private readonly realtime: RealtimeClient;
  private state: ServerState = initialState;
  private readonly listeners = new Set<Listener>();
  private readonly frameListeners = new Set<FrameListener>();
  /** The last event a resumed stream replays; later ones are live. */
  private replayedThrough: number | undefined;
  private readonly resyncListeners = new Set<Listener>();
  /** Events received while a snapshot loads; `undefined` when none is loading. */
  private pending: ServerFrame[] | undefined;
  private syncs = 0;
  /** A refetch of the counts is due once the current refetch finishes. */
  private countsStale = false;
  private typingTimer: { readonly at: number; readonly handle: TimerHandle } | undefined;

  constructor(
    readonly server: ServerSummary,
    private readonly ports: ConnectionPorts,
    token?: Token,
  ) {
    const { clock } = ports;
    const session = new SessionKeeper(server.origin, ports.signIn, clock, token);
    this.rest = new RestClient({ origin: server.origin, fetch: ports.fetch, session, clock });
    this.realtime = new RealtimeClient({
      origin: server.origin,
      session,
      openSocket: ports.openSocket,
      clock,
      random: ports.random,
      onFrame: (frame) => this.guard(() => this.receive(frame)),
      onStatus: (status) => this.setStatus(status),
    });
  }

  readonly getState = (): ServerState => this.state;

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Every frame after it has been applied: the seam for the chat views. */
  onFrame(listener: FrameListener): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  /**
   * After the stream started over and the snapshot was refetched: events may have been
   * missed, so views holding more than the store (message history) refetch too.
   */
  onResync(listener: Listener): () => void {
    this.resyncListeners.add(listener);
    return () => this.resyncListeners.delete(listener);
  }

  start(): void {
    this.realtime.start();
  }

  stop(): void {
    this.syncs += 1;
    this.pending = undefined;
    this.clearTypingTimer();
    this.realtime.stop();
  }

  retry(): void {
    this.realtime.retry();
  }

  /**
   * Refetches the channels and read states, after a change of several requests that may
   * have stopped halfway, such as moving a channel.
   */
  refreshChannels(): void {
    this.refreshCounts();
  }

  typing(channelId: number): boolean {
    return this.realtime.typing(channelId);
  }

  /** This device's presence, reported on this connection and every reconnection. */
  setPresence(status: ClientStatus): void {
    this.realtime.setStatus(status);
  }

  private receive(frame: ServerFrame): void {
    if (frame.type === 'ready') {
      this.replayedThrough = frame.resumed ? frame.cursor.seq : undefined;
    }
    if (frame.type === 'ready' && (!frame.resumed || !this.state.synced)) {
      this.apply(frame);
      this.sync().catch((error: unknown) => this.crashed(error));
    } else if (this.pending) {
      this.pending.push(frame);
    } else {
      this.apply(frame);
    }
  }

  /**
   * Refetches channels and read states, holding back events meanwhile as `sync` does. One
   * that would start while another refetch runs waits for it to finish.
   */
  private refreshCounts(): void {
    if (this.pending) {
      this.countsStale = true;
      return;
    }
    this.countsStale = false;
    this.refresh().catch((error: unknown) => this.crashed(error));
  }

  private async refresh(): Promise<void> {
    const sync = ++this.syncs;
    this.pending = [];
    const counts = await fetchCounts(this.rest);
    if (sync !== this.syncs) {
      return;
    }
    const replay = this.pending;
    this.pending = undefined;
    if (counts.ok) {
      this.update(applyCounts(this.state, counts.value));
    }
    this.replay(replay);
  }

  /** Applies the events held back during a refetch, then any refetch that waited. */
  private replay(frames: readonly ServerFrame[]): void {
    for (const frame of frames) {
      this.apply(frame);
    }
    if (this.countsStale) {
      this.refreshCounts();
    }
  }

  private async sync(): Promise<void> {
    const sync = ++this.syncs;
    this.pending = [];
    this.update({ ...this.state, synced: false });
    const snapshot = await fetchSnapshot(this.rest);
    if (sync !== this.syncs) {
      return;
    }
    const replay = this.pending;
    this.pending = undefined;
    if (!snapshot.ok) {
      const { ok: _, ...failure } = snapshot;
      if (isTransient(failure)) {
        this.realtime.reconnect();
      } else {
        this.realtime.fail(failure);
      }
      return;
    }
    this.update(applySnapshot(this.state, snapshot.value));
    this.replay(replay);
    for (const listener of this.resyncListeners) {
      listener();
    }
  }

  private apply(frame: ServerFrame): void {
    const counts =
      frame.type === 'messageDeleted' &&
      deletionChangesCounts(this.state, frame.channelId, frame.messageId);
    this.update(applyFrame(this.state, frame, this.ports.clock.now()));
    const through = this.replayedThrough;
    const replayed = frame.type !== 'ready' && through !== undefined && frame.seq <= through;
    for (const listener of this.frameListeners) {
      listener(frame, { replayed });
    }
    if (counts) {
      this.refreshCounts();
    }
  }

  /** Runs `action`; a server update that cannot be applied stops the connection. */
  private guard(action: () => void): void {
    try {
      action();
    } catch (error) {
      this.crashed(error);
    }
  }

  private crashed(error: unknown): void {
    console.error(`Could not apply an update from ${this.server.origin}`, error);
    this.syncs += 1;
    this.pending = undefined;
    this.realtime.fail({ reason: 'unexpected' });
  }

  private setStatus(status: RealtimeStatus): void {
    this.update(withStatus(this.state, status));
  }

  private update(state: ServerState): void {
    this.state = state;
    this.scheduleTypingExpiry();
    for (const listener of this.listeners) {
      listener();
    }
  }

  /** Re-renders when the soonest typing indicator expires, so it disappears on time. */
  private scheduleTypingExpiry(): void {
    const at = nextTypingExpiry(this.state);
    if (at === this.typingTimer?.at) {
      return;
    }
    this.clearTypingTimer();
    if (at !== undefined) {
      const { clock } = this.ports;
      const handle = clock.setTimeout(
        () => {
          this.typingTimer = undefined;
          this.update(pruneTyping(this.state, clock.now()));
        },
        Math.max(0, at - clock.now()),
      );
      this.typingTimer = { at, handle };
    }
  }

  private clearTypingTimer(): void {
    if (this.typingTimer) {
      this.ports.clock.clearTimeout(this.typingTimer.handle);
      this.typingTimer = undefined;
    }
  }
}

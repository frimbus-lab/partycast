// Every channel's outbox on one server, outside the views: a message being sent, or one
// that failed, stays with its channel when the reader switches away and comes back. The
// services hold one registry; it keeps the outboxes of each connection.
//
// Messages wait in a queue until the connection can take them (`canSend`), and each
// channel sends one at a time, in the order written, so a burst written offline arrives
// in order once the connection is back. A request that cannot reach the server puts its
// message back in the queue rather than failing it; only the server's refusals fail.

import type { Attachment, Message, SendMessage } from '@partycast/protocol';
import type { ServerFailure } from '../../shared/servers';
import { Listeners } from '../app/listeners';
import { PONG_TIMEOUT_MS } from '../connection/heartbeat';
import type { Clock } from '../connection/ports';
import { isConnectivityFailure } from '../connection/problem';
import type { ServerConnection } from '../store/server-connection';
import { isMessage, normalizeMessage, sendMessage } from './api';
import {
  discarded,
  echoed,
  emptyOutbox,
  isRetriable,
  nextToSend,
  type Outbox,
  queued,
  retrying,
  type SendOutcome,
  sending,
  settled,
} from './outbox';

/**
 * Requests for one message that may miss a server that still looks connected, on one
 * connection, before the message fails. The count starts over with each connection, and
 * misses while the system is offline do not count.
 */
export const MAX_MISSES = 3;
/**
 * After a request missed a server that still looks connected, the queue waits this long,
 * time for the connection's own check to find it dead, before trying again.
 */
export const REQUEUE_DELAY_MS = PONG_TIMEOUT_MS;

export class OutboxRegistry {
  private readonly servers = new WeakMap<ServerConnection, ChannelOutboxes>();
  /** Every server's outboxes, to tell whether anything is unsent. */
  private readonly all = new Set<ChannelOutboxes>();
  private readonly listeners = new Listeners();

  constructor(private readonly clock: Clock) {}

  /** Tells `listener` of every change to any outbox. */
  readonly subscribe = this.listeners.add;

  for(connection: ServerConnection): ChannelOutboxes {
    let outboxes = this.servers.get(connection);
    if (!outboxes) {
      outboxes = new ChannelOutboxes(connection, this.clock);
      this.servers.set(connection, outboxes);
      this.all.add(outboxes);
      outboxes.subscribe(() => this.listeners.emit());
    }
    return outboxes;
  }

  /** Whether a message anywhere is being sent, waits to be, or failed and may be retried. */
  hasPending(): boolean {
    return [...this.all].some((outboxes) => outboxes.hasPending());
  }
}

interface Body {
  readonly channelId: number;
  readonly message: SendMessage;
  /** Puts a refused message back where it was written; says whether it could. */
  readonly restore?: ((failure: ServerFailure) => boolean) | undefined;
}

/** One server's outboxes, by channel, with the bodies to retry. */
export class ChannelOutboxes {
  private readonly outboxes = new Map<number, Outbox>();
  private readonly bodies = new Map<string, Body>();
  private readonly listeners = new Listeners();
  private readonly sentListeners = new Listeners<[Message]>();
  private counter = 0;
  private open = false;
  /** Requests that missed the server, by message, on the current connection. */
  private readonly misses = new Map<string, number>();

  constructor(
    private readonly connection: ServerConnection,
    private readonly clock: Clock,
  ) {
    connection.subscribe(() => this.connectionChanged());
    connection.onFrame((frame) => {
      // Shape-checked before use: a malformed frame must not stop the connection.
      if (frame.type !== 'messageCreated' || !isMessage(frame.message)) {
        return;
      }
      const message = normalizeMessage(frame.message);
      const me = connection.getState().me?.id;
      this.change(message.channelId, (outbox) => echoed(outbox, message, me));
    });
  }

  get(channelId: number): Outbox {
    return this.outboxes.get(channelId) ?? emptyOutbox;
  }

  readonly subscribe = this.listeners.add;

  /** Whether a message here is being sent, waits to be, or failed and may be retried. */
  hasPending(): boolean {
    return this.bodies.size > 0;
  }

  /** Calls `listener` with each message as soon as the server answers that it created it. */
  onSent(listener: (message: Message) => void): () => void {
    return this.sentListeners.add(listener);
  }

  /**
   * Sends `message`. If the server refuses it as invalid, `restore` may take it back,
   * and the copy in the list goes; otherwise the copy stays, failed, to discard.
   */
  send(
    channelId: number,
    message: SendMessage,
    restore?: (failure: ServerFailure) => boolean,
    attachments: readonly Attachment[] = [],
  ): void {
    this.counter += 1;
    const localId = `pending-${this.counter}`;
    this.bodies.set(localId, { channelId, message, restore });
    const now = this.clock.now();
    this.change(channelId, (outbox) => queued(outbox, message.content, localId, now, attachments));
    this.pump(channelId);
  }

  retry(localId: string): void {
    const body = this.bodies.get(localId);
    if (body) {
      this.change(body.channelId, (outbox) => retrying(outbox, localId));
      this.pump(body.channelId);
    }
  }

  discard(localId: string): void {
    const body = this.bodies.get(localId);
    this.bodies.delete(localId);
    if (body) {
      this.change(body.channelId, (outbox) => discarded(outbox, localId));
    }
  }

  /** Sends every channel's next message once the connection can take them. */
  private connectionChanged(): void {
    const open = this.connection.canSend();
    if (open && !this.open) {
      this.misses.clear();
      for (const channelId of this.outboxes.keys()) {
        this.pump(channelId);
      }
    }
    this.open = open;
  }

  /** Sends the channel's next queued message, if the connection can take it. */
  private pump(channelId: number): void {
    const next = this.connection.canSend() ? nextToSend(this.get(channelId)) : undefined;
    if (next) {
      this.change(channelId, (outbox) => sending(outbox, next.localId, this.clock.now()));
      this.deliver(next.localId);
    }
  }

  private deliver(localId: string): void {
    const body = this.bodies.get(localId);
    if (!body) {
      return;
    }
    const settle = (outcome: SendOutcome) => {
      if (!this.settle(localId, body, outcome)) {
        this.pump(body.channelId);
      }
    };
    sendMessage(this.connection.rest, body.channelId, body.message).then(settle, () =>
      settle({ ok: false, reason: 'unexpected' }),
    );
  }

  /** Applies the server's answer; says whether the message went back in the queue. */
  private settle(localId: string, body: Body, outcome: SendOutcome): boolean {
    if (!outcome.ok && isConnectivityFailure(outcome) && this.missed(localId)) {
      this.requeue(localId, body.channelId);
      return true;
    }
    this.misses.delete(localId);
    if (!outcome.ok && this.restored(body, outcome)) {
      this.discard(localId);
    } else {
      this.change(body.channelId, (outbox) => settled(outbox, localId, outcome));
      if (outcome.ok) {
        this.bodies.delete(localId);
        this.sentListeners.emit(outcome.value);
      }
    }
    return false;
  }

  /**
   * Back in the queue after missing the server. The connection checks itself, and the
   * queue tries again shortly in case it still looks fine.
   */
  private requeue(localId: string, channelId: number): void {
    this.change(channelId, (outbox) => retrying(outbox, localId));
    this.connection.checkLink();
    this.clock.setTimeout(() => this.pump(channelId), REQUEUE_DELAY_MS);
  }

  /** Counts a miss; says whether the message may still wait for another try. */
  private missed(localId: string): boolean {
    if (!this.connection.online()) {
      return true;
    }
    const misses = (this.misses.get(localId) ?? 0) + 1;
    this.misses.set(localId, misses);
    return misses < MAX_MISSES;
  }

  /** A refusal of the message itself goes back to where it was written, if it can. */
  private restored(body: Body, failure: ServerFailure): boolean {
    return !isRetriable(failure) && body.restore?.(failure) === true;
  }

  private change(channelId: number, update: (outbox: Outbox) => Outbox): void {
    const before = this.get(channelId);
    const after = update(before);
    if (after !== before) {
      this.outboxes.set(channelId, after);
      this.listeners.emit();
    }
  }
}

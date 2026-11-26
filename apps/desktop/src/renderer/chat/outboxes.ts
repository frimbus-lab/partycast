// Every channel's outbox on one server, outside the views: a message being sent, or one
// that failed, stays with its channel when the reader switches away and comes back. The
// services hold one registry; it keeps the outboxes of each connection.

import type { Message, SendMessage } from '@partycast/protocol';

import type { Clock } from '../connection/ports';
import type { ServerConnection } from '../store/server-connection';
import { isMessage, normalizeMessage, sendMessage } from './api';
import { discarded, echoed, emptyOutbox, type Outbox, queued, retrying, settled } from './outbox';

export class OutboxRegistry {
  private readonly servers = new WeakMap<ServerConnection, ChannelOutboxes>();

  constructor(private readonly clock: Pick<Clock, 'now'>) {}

  for(connection: ServerConnection): ChannelOutboxes {
    let outboxes = this.servers.get(connection);
    if (!outboxes) {
      outboxes = new ChannelOutboxes(connection, this.clock);
      this.servers.set(connection, outboxes);
    }
    return outboxes;
  }
}

interface Body {
  readonly channelId: number;
  readonly message: SendMessage;
}

/** One server's outboxes, by channel, with the bodies to retry. */
export class ChannelOutboxes {
  private readonly outboxes = new Map<number, Outbox>();
  private readonly bodies = new Map<string, Body>();
  private readonly listeners = new Set<() => void>();
  private readonly sentListeners = new Set<(message: Message) => void>();
  private counter = 0;

  constructor(
    private readonly connection: ServerConnection,
    private readonly clock: Pick<Clock, 'now'>,
  ) {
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

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Calls `listener` with each message as soon as the server answers that it created it. */
  onSent(listener: (message: Message) => void): () => void {
    this.sentListeners.add(listener);
    return () => this.sentListeners.delete(listener);
  }

  send(channelId: number, message: SendMessage): void {
    this.counter += 1;
    const localId = `pending-${this.counter}`;
    this.bodies.set(localId, { channelId, message });
    this.change(channelId, (outbox) => queued(outbox, message.content, localId, this.clock.now()));
    this.deliver(localId);
  }

  retry(localId: string): void {
    const body = this.bodies.get(localId);
    if (body) {
      this.change(body.channelId, (outbox) => retrying(outbox, localId));
      this.deliver(localId);
    }
  }

  discard(localId: string): void {
    const body = this.bodies.get(localId);
    this.bodies.delete(localId);
    if (body) {
      this.change(body.channelId, (outbox) => discarded(outbox, localId));
    }
  }

  private deliver(localId: string): void {
    const body = this.bodies.get(localId);
    if (!body) {
      return;
    }
    const settle = (outcome: Parameters<typeof settled>[2]) => {
      this.change(body.channelId, (outbox) => settled(outbox, localId, outcome));
      if (outcome.ok) {
        this.bodies.delete(localId);
        for (const listener of this.sentListeners) {
          listener(outcome.value);
        }
      }
    };
    sendMessage(this.connection.rest, body.channelId, body.message).then(settle, () =>
      settle({ ok: false, reason: 'unexpected' }),
    );
  }

  private change(channelId: number, update: (outbox: Outbox) => Outbox): void {
    const before = this.get(channelId);
    const after = update(before);
    if (after !== before) {
      this.outboxes.set(channelId, after);
      for (const listener of this.listeners) {
        listener();
      }
    }
  }
}

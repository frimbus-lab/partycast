// Every channel's outbox on one server, outside the views: a message being sent, or one
// that failed, stays with its channel when the reader switches away and comes back. The
// services hold one registry; it keeps the outboxes of each connection.

import type { Message, SendMessage } from '@partycast/protocol';
import type { ServerFailure } from '../../shared/servers';
import { Listeners } from '../app/listeners';
import type { Clock } from '../connection/ports';
import type { ServerConnection } from '../store/server-connection';
import { isMessage, normalizeMessage, sendMessage } from './api';
import {
  discarded,
  echoed,
  emptyOutbox,
  isRetriable,
  type Outbox,
  queued,
  retrying,
  settled,
} from './outbox';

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

  readonly subscribe = this.listeners.add;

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
  ): void {
    this.counter += 1;
    const localId = `pending-${this.counter}`;
    this.bodies.set(localId, { channelId, message, restore });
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
      if (!outcome.ok && this.restored(body, outcome)) {
        this.discard(localId);
        return;
      }
      this.change(body.channelId, (outbox) => settled(outbox, localId, outcome));
      if (outcome.ok) {
        this.bodies.delete(localId);
        this.sentListeners.emit(outcome.value);
      }
    };
    sendMessage(this.connection.rest, body.channelId, body.message).then(settle, () =>
      settle({ ok: false, reason: 'unexpected' }),
    );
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

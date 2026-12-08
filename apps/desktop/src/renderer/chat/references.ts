// The messages that replies point to, for their previews. A loaded one comes from the
// timeline; any other is fetched once (`around` with a page of one) and kept, and a
// deleted one is remembered as deleted (`not_found`, or `messageDeleted` live).

import type { Message } from '@partycast/protocol';

import type { ServerConnection } from '../store/server-connection';
import { fetchMessage } from './api';
import type { LiveEvent } from './live';
import { findMessage, type Timeline } from './timeline';

export type Reference =
  | { readonly kind: 'message'; readonly message: Message }
  | { readonly kind: 'deleted' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'unavailable' };

/** What is known of the messages replied to that are not loaded, by id. */
export type Known = ReadonlyMap<number, Reference>;

export const noReferences: Known = new Map();

export interface ReferenceSource {
  readonly connection: ServerConnection;
  readonly channelId: number;
}

/**
 * Fetches the messages replied to, each once. The channel's chat keeps what is known
 * (`channel-chat.ts`); this tells it what each fetch brought, through `change`.
 */
export class References {
  private requested = new Set<number>();

  constructor(
    private readonly source: ReferenceSource,
    private readonly change: (change: (known: Known) => Known) => void,
  ) {}

  /** Fetches what `timeline`'s messages reply to that is neither loaded nor asked for yet. */
  fetch(timeline: Timeline): void {
    const { connection, channelId } = this.source;
    for (const id of missingReferences(timeline, this.requested)) {
      this.requested.add(id);
      fetchMessage(connection.rest, channelId, id).then(
        (result) => this.change((known) => remembered(known, id, outcome(result))),
        () => this.change((known) => remembered(known, id, { kind: 'unavailable' })),
      );
    }
  }

  /** `known` after a realtime event: a deletion, or an edit of a message asked for. */
  heard(known: Known, event: LiveEvent): Known {
    if (event.kind === 'deleted') {
      return remembered(known, event.id, { kind: 'deleted' });
    }
    if (event.kind === 'updated' && this.requested.has(event.message.id)) {
      return remembered(known, event.message.id, { kind: 'message', message: event.message });
    }
    return known;
  }

  /** After a resync, everything is asked for again. */
  forget(): void {
    this.requested = new Set();
  }
}

/** Ids that loaded messages reply to, which are neither loaded nor requested yet. */
export function missingReferences(timeline: Timeline, requested: ReadonlySet<number>): number[] {
  const ids = new Set<number>();
  for (const message of timeline.messages) {
    const id = message.replyTo;
    if (id !== undefined && !requested.has(id) && !findMessage(timeline, id)) {
      ids.add(id);
    }
  }
  return [...ids];
}

function remembered(known: Known, id: number, reference: Reference): Known {
  return new Map(known).set(id, reference);
}

function outcome(result: Awaited<ReturnType<typeof fetchMessage>>): Reference {
  if (result.ok) {
    return { kind: 'message', message: result.value };
  }
  return result.reason === 'not_found' ? { kind: 'deleted' } : { kind: 'unavailable' };
}

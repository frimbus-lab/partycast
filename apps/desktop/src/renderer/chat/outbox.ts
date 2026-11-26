// Messages being sent in one channel, shown at once and reconciled with what the server
// creates. A sent message reaches the client twice, over HTTP and as `messageCreated`, in
// either order: the first to arrive replaces the pending copy, and the timeline keeps
// each id once. Each delivery that arrives first is remembered until the other comes, so
// the second never replaces a copy that belongs to another message.
//
// HTTP names the copy exactly. An echo (the member's own message in this channel) names it
// only by content, so the rule is: the copies that match it are those with the same
// content, sending or failed, written within `ECHO_WINDOW_SECONDS` of the message. One
// match is replaced. Of several, the oldest is replaced when all have failed; otherwise
// the copies wait for their HTTP answers. A failed copy is matched because its answer may
// have been lost after the server created the message: replacing it means a retry cannot
// send the message twice.

import type { Message } from '@partycast/protocol';

import type { ServerFailure } from '../../shared/servers';

/** How far apart, in seconds, a copy and its echo may have been written. */
export const ECHO_WINDOW_SECONDS = 60;

export interface PendingMessage {
  /** Local only; never sent. */
  readonly localId: string;
  readonly content: string;
  /** Unix seconds, when the member pressed Enter. */
  readonly createdAt: number;
  readonly state: 'sending' | 'failed';
  readonly failure?: ServerFailure;
}

export interface Outbox {
  readonly pending: readonly PendingMessage[];
  /** Messages HTTP delivered whose echo has not arrived yet. */
  readonly awaitingEcho: ReadonlySet<number>;
  /** Messages whose echo arrived, matching no single copy, before their HTTP answer. */
  readonly awaitingHttp: ReadonlySet<number>;
}

export const emptyOutbox: Outbox = {
  pending: [],
  awaitingEcho: new Set(),
  awaitingHttp: new Set(),
};

export type SendOutcome =
  | { readonly ok: true; readonly value: Message }
  | ({ readonly ok: false } & ServerFailure);

export function queued(outbox: Outbox, content: string, localId: string, now: number): Outbox {
  const item: PendingMessage = {
    localId,
    content,
    createdAt: Math.floor(now / 1000),
    state: 'sending',
  };
  return { ...outbox, pending: [...outbox.pending, item] };
}

/** `messageCreated` for one of the member's own messages. */
export function echoed(outbox: Outbox, message: Message, me: number | undefined): Outbox {
  if (me === undefined || message.authorId !== me) {
    return outbox;
  }
  if (outbox.awaitingEcho.has(message.id)) {
    return { ...outbox, awaitingEcho: without(outbox.awaitingEcho, message.id) };
  }
  const matches = outbox.pending.filter((pending) => matchesEcho(pending, message));
  const [match] = matches;
  if (!match) {
    // Sent from another device, or long ago.
    return outbox;
  }
  if (matches.length === 1 || matches.every((pending) => pending.state === 'failed')) {
    return withoutItem(outbox, match.localId);
  }
  return { ...outbox, awaitingHttp: new Set(outbox.awaitingHttp).add(message.id) };
}

function matchesEcho(pending: PendingMessage, message: Message): boolean {
  return (
    pending.content === message.content &&
    Math.abs(pending.createdAt - message.createdAt) <= ECHO_WINDOW_SECONDS
  );
}

/** The HTTP answer for `localId`: gone once sent, or kept with its failure. */
export function settled(outbox: Outbox, localId: string, outcome: SendOutcome): Outbox {
  if (!outcome.ok) {
    const { ok: _, ...failure } = outcome;
    return mapItem(outbox, localId, (pending) => ({ ...pending, state: 'failed', failure }));
  }
  const { id } = outcome.value;
  const present = outbox.pending.some((pending) => pending.localId === localId);
  if (outbox.awaitingHttp.has(id)) {
    return { ...withoutItem(outbox, localId), awaitingHttp: without(outbox.awaitingHttp, id) };
  }
  // Already replaced by its echo, the message is complete; otherwise the echo is to come.
  return present
    ? { ...withoutItem(outbox, localId), awaitingEcho: new Set(outbox.awaitingEcho).add(id) }
    : outbox;
}

/** Failures a retry cannot fix: the server refused the message itself. */
const REFUSALS: ReadonlySet<string> = new Set(['bad_request', 'invalid_message']);

/** Whether sending again might work: the message was fine, the moment was not. */
export function isRetriable(failure: ServerFailure | undefined): boolean {
  return failure === undefined || !REFUSALS.has(failure.reason);
}

export function retrying(outbox: Outbox, localId: string): Outbox {
  return mapItem(outbox, localId, ({ failure: _, ...rest }) => ({ ...rest, state: 'sending' }));
}

export function discarded(outbox: Outbox, localId: string): Outbox {
  return withoutItem(outbox, localId);
}

function without(ids: ReadonlySet<number>, id: number): Set<number> {
  const copy = new Set(ids);
  copy.delete(id);
  return copy;
}

function withoutItem(outbox: Outbox, localId: string): Outbox {
  return { ...outbox, pending: outbox.pending.filter((pending) => pending.localId !== localId) };
}

function mapItem(
  outbox: Outbox,
  localId: string,
  change: (pending: PendingMessage) => PendingMessage,
): Outbox {
  const pending = outbox.pending.map((item) => (item.localId === localId ? change(item) : item));
  return { ...outbox, pending };
}

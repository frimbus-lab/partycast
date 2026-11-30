// Realtime message events for one channel, shape-checked like HTTP pages, and how they
// change the timeline.

import type { Message, ServerFrame } from '@partycast/protocol';
import type { RefObject } from 'react';

import type { ServerConnection } from '../store/server-connection';

import { isMessage, normalizeMessage } from './api';
import {
  type Timeline,
  withArrival,
  withoutMessage,
  withoutReactionsOf,
  withUpdate,
} from './timeline';

export type LiveEvent =
  | { readonly kind: 'created' | 'updated'; readonly message: Message }
  | { readonly kind: 'deleted'; readonly id: number }
  /** A member left or was removed: their reactions go (chat.md §9). */
  | { readonly kind: 'removed'; readonly memberId: number };

/** The event `frame` makes for `channelId`, if any; a malformed message is ignored. */
export function liveEvent(frame: ServerFrame, channelId: number): LiveEvent | undefined {
  if (frame.type === 'memberRemoved') {
    return { kind: 'removed', memberId: frame.memberId };
  }
  if (frame.type === 'messageDeleted') {
    return frame.channelId === channelId ? { kind: 'deleted', id: frame.messageId } : undefined;
  }
  if (frame.type !== 'messageCreated' && frame.type !== 'messageUpdated') {
    return undefined;
  }
  if (!isMessage(frame.message) || frame.message.channelId !== channelId) {
    return undefined;
  }
  const kind = frame.type === 'messageCreated' ? 'created' : 'updated';
  return { kind, message: normalizeMessage(frame.message) };
}

/** `event` applied to `timeline`; `follow` keeps an arrival's view at the live end. */
export function applyLive(timeline: Timeline, event: LiveEvent, follow: boolean): Timeline {
  switch (event.kind) {
    case 'created':
      return withArrival(timeline, event.message, follow);
    case 'updated':
      return withUpdate(timeline, event.message);
    case 'removed':
      return withoutReactionsOf(timeline, event.memberId);
    default:
      return withoutMessage(timeline, event.id);
  }
}

/**
 * Live events kept while page requests are out. A page reflects the channel when the
 * server answered, so the events since its request are applied again on top of it:
 * nothing that arrived meanwhile is lost, and applying one twice changes nothing.
 */
export class LiveLog {
  private events: LiveEvent[] = [];
  private outstanding = 0;

  record(event: LiveEvent): void {
    if (this.outstanding > 0) {
      this.events.push(event);
    }
  }

  /** A request starts; returns where its events begin. */
  begin(): number {
    this.outstanding += 1;
    return this.events.length;
  }

  since(start: number): readonly LiveEvent[] {
    return this.events.slice(start);
  }

  /** A request ends; once none is out, the log is cleared. */
  end(): void {
    this.outstanding -= 1;
    if (this.outstanding === 0) {
      this.events = [];
    }
  }
}

/** Whether an arrival keeps the view at the live end: the reader follows, or sent it. */
export function follows(
  source: { readonly connection: ServerConnection; readonly following: RefObject<boolean> },
  event: LiveEvent,
): boolean {
  const mine =
    event.kind === 'created' && event.message.authorId === source.connection.getState().me?.id;
  return source.following.current || mine;
}

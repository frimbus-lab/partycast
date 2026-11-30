// The loaded stretch of one channel's history, and the pure functions that change it:
// pages from HTTP and live events. At most `MAX_RETAINED` messages are kept, so the DOM
// stays bounded however far the reader scrolls; trimming one end marks it as having more,
// to load again when the reader returns there.

import type { Message } from '@partycast/protocol';

import { PAGE_SIZE } from './api';

/** Four pages: enough to scroll comfortably, small enough to render without windowing. */
export const MAX_RETAINED = 4 * PAGE_SIZE;

export interface Timeline {
  /** Ascending by id, each id once. */
  readonly messages: readonly Message[];
  /** Older messages exist that are not loaded. */
  readonly hasOlder: boolean;
  /** Newer messages exist that are not loaded: the view is away from the live end. */
  readonly hasNewer: boolean;
  /** For a page loaded after a read position, that position: its first message follows it. */
  readonly after?: number;
}

export const emptyTimeline: Timeline = { messages: [], hasOlder: false, hasNewer: false };

/** The newest page: the live end. */
export function fromLatest(page: readonly Message[]): Timeline {
  return { messages: page, hasOlder: page.length >= PAGE_SIZE, hasNewer: false };
}

/**
 * A page around a message, for a jump to a reply: away from the live end unless it reaches
 * the channel's newest message. A short page is the whole channel.
 */
export function fromAround(page: readonly Message[], newestId: number | undefined): Timeline {
  if (page.length < PAGE_SIZE) {
    return { messages: page, hasOlder: false, hasNewer: false };
  }
  return { messages: page, hasOlder: true, hasNewer: (page.at(-1)?.id ?? 0) < (newestId ?? 0) };
}

/** The page after the read position, for a jump to the first unread message. */
export function fromAfter(page: readonly Message[], after: number): Timeline {
  return { messages: page, hasOlder: true, hasNewer: page.length >= PAGE_SIZE, after };
}

/** An older page, prepended; the newest messages beyond the cap are let go. */
export function withOlder(timeline: Timeline, page: readonly Message[]): Timeline {
  const merged = { ...timeline, messages: merge(page, timeline.messages) };
  return keepOldest({ ...merged, hasOlder: page.length >= PAGE_SIZE });
}

/** A newer page, appended; the oldest messages beyond the cap are let go. */
export function withNewer(timeline: Timeline, page: readonly Message[]): Timeline {
  const merged = { ...timeline, messages: merge(timeline.messages, page) };
  return keepNewest({ ...merged, hasNewer: page.length >= PAGE_SIZE });
}

/**
 * A message that just arrived. Away from the live end it is not shown (the gap before it
 * is not loaded). `following` says whether the reader is at the bottom: if so the oldest
 * messages make room, otherwise the newest go and the view leaves the live end.
 */
export function withArrival(timeline: Timeline, message: Message, following: boolean): Timeline {
  if (timeline.hasNewer) {
    return timeline;
  }
  const merged = { ...timeline, messages: merge(timeline.messages, [message]) };
  return following ? keepNewest(merged) : keepOldest(merged);
}

/** An edit or reaction change: the message as it is now, if it is loaded. */
export function withUpdate(timeline: Timeline, message: Message): Timeline {
  const index = indexOf(timeline.messages, message.id);
  if (index === -1) {
    return timeline;
  }
  const messages = [...timeline.messages];
  messages[index] = message;
  return { ...timeline, messages };
}

/** `timeline` without the reactions of a member who was removed (chat.md §9). */
export function withoutReactionsOf(timeline: Timeline, memberId: number): Timeline {
  const strip = (message: Message): Message => {
    if (!message.reactions.some((reaction) => reaction.memberIds.includes(memberId))) {
      return message;
    }
    const reactions = message.reactions
      .map((reaction) => ({
        ...reaction,
        memberIds: reaction.memberIds.filter((id) => id !== memberId),
      }))
      .filter((reaction) => reaction.memberIds.length > 0);
    return { ...message, reactions };
  };
  return { ...timeline, messages: timeline.messages.map(strip) };
}

export function withoutMessage(timeline: Timeline, id: number): Timeline {
  const index = indexOf(timeline.messages, id);
  if (index === -1) {
    return timeline;
  }
  return { ...timeline, messages: timeline.messages.toSpliced(index, 1) };
}

/** The loaded message with `id`, if any. */
export function findMessage(timeline: Timeline, id: number): Message | undefined {
  return timeline.messages[indexOf(timeline.messages, id)];
}

function keepNewest(timeline: Timeline): Timeline {
  const excess = timeline.messages.length - MAX_RETAINED;
  return excess > 0
    ? { ...timeline, messages: timeline.messages.slice(excess), hasOlder: true }
    : timeline;
}

function keepOldest(timeline: Timeline): Timeline {
  return timeline.messages.length > MAX_RETAINED
    ? { ...timeline, messages: timeline.messages.slice(0, MAX_RETAINED), hasNewer: true }
    : timeline;
}

/** Two ascending lists as one, each id once; `later`'s copy wins, being newer data. */
function merge(earlier: readonly Message[], later: readonly Message[]): Message[] {
  const result: Message[] = [];
  let a = 0;
  let b = 0;
  while (a < earlier.length || b < later.length) {
    const left = earlier[a];
    const right = later[b];
    if (right === undefined || (left !== undefined && left.id < right.id)) {
      result.push(left as Message);
      a += 1;
    } else {
      result.push(right);
      a += left?.id === right.id ? 1 : 0;
      b += 1;
    }
  }
  return result;
}

/** Binary search: the index of `id` in ascending `messages`, or -1. */
function indexOf(messages: readonly Message[], id: number): number {
  let low = 0;
  let high = messages.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const candidate = (messages[middle] as Message).id;
    if (candidate === id) {
      return middle;
    }
    if (candidate < id) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return -1;
}

// What the reader has not seen: the unread divider's place and the "N new messages since"
// summary, from the read position the channel opened with. Pure.

import type { Message } from '@partycast/protocol';

import type { Timeline } from './timeline';

export interface UnreadSummary {
  /** New messages loaded; with `more`, a lower bound. */
  readonly count: number;
  /** The first new message is older than any loaded, so `count` is incomplete. */
  readonly more: boolean;
  /** When the first loaded new message was sent, Unix seconds. */
  readonly since: number;
}

/** Messages after `unreadAfter` by others, or `undefined` when there are none. */
export function unreadSummary(
  timeline: Timeline,
  unreadAfter: number | undefined,
  me: number | undefined,
): UnreadSummary | undefined {
  if (unreadAfter === undefined) {
    return undefined;
  }
  const unread = timeline.messages.filter(
    (message: Message) => message.id > unreadAfter && message.authorId !== me,
  );
  const first = unread[0];
  if (!first) {
    return undefined;
  }
  const oldest = timeline.messages[0]?.id ?? 0;
  return {
    count: unread.length,
    more: timeline.hasOlder && oldest > unreadAfter,
    since: first.createdAt,
  };
}

/**
 * Whether the "new messages" pill shows: there is something new, the channel still has
 * unread messages (reading to the bottom marks them read), and the divider is out of view:
 * above the viewport, or not loaded at all.
 */
export function showsUnreadPill(state: {
  readonly summary: UnreadSummary | undefined;
  readonly stillUnread: boolean;
  readonly dividerAbove: boolean;
  readonly dividerLoaded: boolean;
}): boolean {
  return (
    state.summary !== undefined && state.stillUnread && (state.dividerAbove || !state.dividerLoaded)
  );
}

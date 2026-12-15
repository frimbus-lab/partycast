// What the list shows of a channel's state (`channel-chat.ts`), which holds the history
// as the server has it: the member's pending changes are laid over it, their own
// deletions leave a placeholder at once, and a reply's preview finds its message. Pure.

import { applyOverlay, type Overlay, type OverlayContext } from './actions/optimistic';
import type { DeletedMessage } from './deleted';
import type { Known, Reference } from './references';
import { findMessage, type Timeline } from './timeline';

/** The timeline with the member's pending changes applied. */
export function shownTimeline(
  timeline: Timeline,
  overlay: Overlay,
  context: OverlayContext,
): Timeline {
  const messages = applyOverlay(timeline.messages, overlay, context);
  return messages === timeline.messages ? timeline : { ...timeline, messages };
}

/**
 * The deleted messages shown as placeholders: `confirmed`, those the server said were
 * deleted while they were loaded (`deleted.ts`), and the member's own deletions still on
 * their way, which leave their placeholder at once.
 */
export function shownDeleted(
  confirmed: readonly DeletedMessage[],
  timeline: Timeline,
  overlay: Overlay,
): readonly DeletedMessage[] {
  const pending = overlay.flatMap(({ change, messageId }) => {
    const message = change.kind === 'delete' ? findMessage(timeline, messageId) : undefined;
    return message ? [{ id: message.id, createdAt: message.createdAt }] : [];
  });
  if (pending.length === 0) {
    return confirmed;
  }
  const known = new Set(confirmed.map(({ id }) => id));
  const added = pending.filter(({ id }) => !known.has(id));
  return [...confirmed, ...added].sort((a, b) => a.id - b.id);
}

/**
 * What a reply to a message shows: the loaded message, else what is `known` of it. A
 * reply to a message deleted here reads as deleted, even before the server says so.
 */
export function referenceIn(
  timeline: Timeline,
  known: Known,
  deleted: readonly DeletedMessage[],
): (id: number) => Reference {
  const gone = new Set(deleted.map(({ id }) => id));
  return (id) => {
    if (gone.has(id)) {
      return { kind: 'deleted' };
    }
    const loaded = findMessage(timeline, id);
    return loaded ? { kind: 'message', message: loaded } : (known.get(id) ?? { kind: 'loading' });
  };
}

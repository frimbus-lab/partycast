// The deleted messages one channel shows as placeholders: those the server said were
// deleted while they were loaded (`deleted.ts`), and the member's own deletions still on
// their way, which leave their placeholder at once.

import type { Message } from '@partycast/protocol';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { useServices } from '../app/services';
import type { ServerConnection } from '../store/server-connection';
import type { Overlay } from './actions/optimistic';
import type { DeletedMessage } from './deleted';
import { liveEvent } from './live';
import { findMessage, type Timeline } from './timeline';

export function useDeleted(
  connection: ServerConnection,
  channelId: number,
  timeline: Timeline,
  overlay: Overlay,
): readonly DeletedMessage[] {
  const confirmed = useConfirmedDeletions(connection, channelId, timeline);
  return useMemo(() => {
    const pending = overlay.flatMap(({ change, messageId }) => {
      const message = change.kind === 'delete' ? findMessage(timeline, messageId) : undefined;
      return message ? [placeOf(message)] : [];
    });
    if (pending.length === 0) {
      return confirmed;
    }
    const known = new Set(confirmed.map(({ id }) => id));
    const added = pending.filter(({ id }) => !known.has(id));
    return [...confirmed, ...added].sort((a, b) => a.id - b.id);
  }, [confirmed, overlay, timeline]);
}

/** Records each loaded message `messageDeleted` removes, and reads the channel's record. */
function useConfirmedDeletions(
  connection: ServerConnection,
  channelId: number,
  timeline: Timeline,
): readonly DeletedMessage[] {
  const { deletedMessages } = useServices();
  const origin = connection.server.origin;
  // The timeline as last rendered: a deletion is heard before it leaves the timeline.
  const latest = useRef(timeline);
  latest.current = timeline;
  useEffect(
    () =>
      connection.onFrame((frame) => {
        const event = liveEvent(frame, channelId);
        const message = event?.kind === 'deleted' && findMessage(latest.current, event.id);
        if (message) {
          deletedMessages.add(origin, channelId, placeOf(message));
        }
      }),
    [connection, channelId, origin, deletedMessages],
  );
  return useSyncExternalStore(deletedMessages.subscribe, () =>
    deletedMessages.get(origin, channelId),
  );
}

function placeOf(message: Message): DeletedMessage {
  return { id: message.id, createdAt: message.createdAt };
}

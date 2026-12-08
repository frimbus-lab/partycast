// One channel's outbox, as the view shows it: kept by the services' registry
// (`outboxes.ts`), so it outlives the view. The channel's chat (`channel-chat.ts`) adds
// each message to the timeline once the server has created it. The seam for replies and
// silent sends in a later change is `SendMessage`.

import type { Attachment, SendMessage } from '@partycast/protocol';
import { useMemo, useSyncExternalStore } from 'react';

import type { ServerFailure } from '../../shared/servers';
import { useServices } from '../app/services';
import type { ServerConnection } from '../store/server-connection';
import type { PendingMessage } from './outbox';

export interface OutboxModel {
  readonly pending: readonly PendingMessage[];
  /**
   * Sends `message` with the `attachments` it lists; `restore` may take it back if the
   * server refuses it as invalid.
   */
  send(
    message: SendMessage,
    restore?: (failure: ServerFailure) => boolean,
    attachments?: readonly Attachment[],
  ): void;
  retry(localId: string): void;
  discard(localId: string): void;
}

export function useOutbox(connection: ServerConnection, channelId: number): OutboxModel {
  const outboxes = useServices().outboxes.for(connection);
  const outbox = useSyncExternalStore(outboxes.subscribe, () => outboxes.get(channelId));
  return useMemo(
    () => ({
      pending: outbox.pending,
      send: (message, restore, attachments) =>
        outboxes.send(channelId, message, restore, attachments),
      retry: (localId) => outboxes.retry(localId),
      discard: (localId) => outboxes.discard(localId),
    }),
    [outbox, outboxes, channelId],
  );
}

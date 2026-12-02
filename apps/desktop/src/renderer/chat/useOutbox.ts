// One channel's outbox, as the view shows it: kept by the services' registry
// (`outboxes.ts`), so it outlives the view. The seam for replies and silent sends in a
// later change is `SendMessage`.

import type { Attachment, Message, SendMessage } from '@partycast/protocol';
import { useEffect, useMemo, useSyncExternalStore } from 'react';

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

export interface OutboxSource {
  readonly connection: ServerConnection;
  readonly channelId: number;
  /** The created message, as soon as the server answers. */
  readonly sent: (message: Message) => void;
}

export function useOutbox({ connection, channelId, sent }: OutboxSource): OutboxModel {
  const outboxes = useServices().outboxes.for(connection);
  const outbox = useSyncExternalStore(outboxes.subscribe, () => outboxes.get(channelId));
  useEffect(
    () =>
      outboxes.onSent((message) => {
        if (message.channelId === channelId) {
          sent(message);
        }
      }),
    [outboxes, channelId, sent],
  );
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

// One channel's files being attached (`uploads.ts`), as the composer and the drop target
// use them, with the limits the server reports.

import type { Attachment, AttachmentLimits } from '@partycast/protocol';
import { useMemo, useSyncExternalStore } from 'react';

import { useServices } from '../../app/services';
import type { ServerConnection } from '../../store/server-connection';
import { takesFiles } from './limits';
import type { Upload } from './upload-state';

export interface UploadsModel {
  readonly items: readonly Upload[];
  /** The server's limits, when it takes files at all. */
  readonly limits: AttachmentLimits | undefined;
  add(files: readonly File[]): void;
  remove(localId: string): void;
  retry(localId: string): void;
  /** The uploaded files, which leave the composer with the message. */
  take(): Attachment[];
  /** Puts back the files of a message the server refused. */
  restore(attachments: readonly Attachment[]): void;
}

export function useUploads(connection: ServerConnection, channelId: number): UploadsModel {
  const uploads = useServices().uploads.for(connection);
  const items = useSyncExternalStore(uploads.subscribe, () => uploads.get(channelId));
  const reported = useSyncExternalStore(
    connection.subscribe,
    () => connection.getState().server.attachments,
  );
  const limits = takesFiles(reported) ? reported : undefined;
  return useMemo(
    () => ({
      items,
      limits,
      add: (files) => uploads.add(channelId, files),
      remove: (localId) => uploads.remove(channelId, localId),
      retry: (localId) => uploads.retry(channelId, localId),
      take: () => uploads.take(channelId),
      restore: (attachments) => uploads.restore(channelId, attachments),
    }),
    [items, limits, uploads, channelId],
  );
}

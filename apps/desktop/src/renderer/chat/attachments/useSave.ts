// Saving an attachment: the renderer hands the main process the server, the file's id
// and name, and its session token for that server; the main process checks them, asks
// where to save in a native dialog and downloads the file there (ADR 0025).

import type { Attachment } from '@partycast/protocol';
import { useCallback, useState } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { failureMessage } from '../../i18n/failures';
import { useChatModel } from '../useChat';

export type SaveState =
  | { readonly kind: 'idle' | 'saving' | 'saved' }
  | { readonly kind: 'failed'; readonly reason: string };

export function useSave(attachment: Attachment) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const { connection } = useChatModel();
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const save = useCallback(() => {
    setState({ kind: 'saving' });
    const { id, name } = attachment;
    const origin = connection.server.origin;
    void connection.rest
      .token()
      .then((token) =>
        token.ok ? bridge.attachments.save({ origin, id, name, token: token.token }) : token,
      )
      .catch(() => ({ ok: false, reason: 'unexpected' }) as const)
      .then((result) => {
        if (result.ok) {
          setState({ kind: 'saved' });
        } else if (result.reason === 'cancelled') {
          setState({ kind: 'idle' });
        } else {
          setState({ kind: 'failed', reason: failureMessage(t, result) });
        }
      });
  }, [attachment, bridge, connection, t]);
  return { state, save };
}

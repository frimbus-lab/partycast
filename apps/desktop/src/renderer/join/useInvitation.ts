// Inspects an invitation link through the main process: the community name, the origin
// and whether its fingerprint conflicts with the one this device pinned.

import { useCallback, useEffect, useRef, useState } from 'react';

import type { InvitationPreview, ServerFailure } from '../../shared/servers';
import { useServices } from '../app/services';
import { settle } from '../app/settle';

export type InvitationState =
  | { readonly phase: 'checking' }
  | { readonly phase: 'failed'; readonly failure: ServerFailure }
  | { readonly phase: 'ready'; readonly preview: InvitationPreview };

/** Whether the server's key changed since this device pinned it (a reinstall, or worse). */
export function hasPinConflict(preview: InvitationPreview): boolean {
  return preview.pinnedFingerprint !== null && preview.pinnedFingerprint !== preview.fingerprint;
}

export function useInvitation(link: string): { state: InvitationState; recheck: () => void } {
  const { bridge } = useServices();
  const [state, setState] = useState<InvitationState>({ phase: 'checking' });
  /** Only the newest check may set the state. */
  const latest = useRef(0);

  const check = useCallback(() => {
    const request = ++latest.current;
    setState({ phase: 'checking' });
    void settle(bridge.servers.inspect(link), 'inspect the invitation').then((result) => {
      if (request === latest.current) {
        setState(
          result.ok
            ? { phase: 'ready', preview: result.value }
            : { phase: 'failed', failure: result },
        );
      }
    });
  }, [bridge, link]);

  useEffect(() => {
    check();
    return () => {
      latest.current += 1;
    };
  }, [check]);

  return { state, recheck: check };
}

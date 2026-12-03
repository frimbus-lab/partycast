// A recovery link through the main process, named by its handle: the community it points
// to, then redeeming it. Only the newest check may set the state.

import { useCallback, useEffect, useRef, useState } from 'react';

import type { Recovered, RecoveryPreview } from '../../shared/recovery';
import type { ServerFailure } from '../../shared/servers';
import { useServices } from '../app/services';
import { settle } from '../app/settle';

export type RecoveryState =
  | { readonly phase: 'checking' }
  | { readonly phase: 'failed'; readonly failure: ServerFailure }
  | { readonly phase: 'ready'; readonly preview: RecoveryPreview }
  | {
      readonly phase: 'refused';
      readonly preview: RecoveryPreview;
      readonly failure: ServerFailure;
    }
  | { readonly phase: 'done'; readonly preview: RecoveryPreview; readonly recovered: Recovered };

/** The state of the link `handle`; `null` stands for a pasted link that did not parse. */
export function useRecovery(handle: string | null) {
  const { bridge } = useServices();
  const [state, setState] = useState<RecoveryState>({ phase: 'checking' });
  const latest = useRef(0);
  const check = useCallback(() => {
    const request = ++latest.current;
    setState({ phase: 'checking' });
    const inspected =
      handle === null
        ? Promise.resolve({ ok: false, reason: 'invalid_link' } as const)
        : settle(bridge.recovery.inspect(handle), 'inspect the recovery link');
    void inspected.then((result) => {
      if (request === latest.current) {
        setState(result.ok ? ready(result.value) : { phase: 'failed', failure: result });
      }
    });
  }, [bridge, handle]);
  useEffect(() => {
    check();
    return () => {
      latest.current += 1;
    };
  }, [check]);
  return { state, setState, recheck: check };
}

/** A preview the device cannot use as it is is refused at once, with nothing signed. */
function ready(preview: RecoveryPreview): RecoveryState {
  if (!preview.supported) {
    return { phase: 'refused', preview, failure: { reason: 'feature_disabled' } };
  }
  const conflict =
    preview.pinnedFingerprint !== null && preview.pinnedFingerprint !== preview.fingerprint;
  return conflict
    ? { phase: 'refused', preview, failure: { reason: 'pin_conflict' } }
    : { phase: 'ready', preview };
}

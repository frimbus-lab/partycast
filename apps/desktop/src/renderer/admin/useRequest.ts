// One change at a time, sent from a form or button: whether it is in flight, and why the
// server refused the last one. Failures are values (rest.ts); a request that rejects
// anyway reads as `unexpected`.

import { useCallback, useState } from 'react';

import type { RestResult } from '../connection/rest';
import type { Failure } from '../i18n/failures';

export interface RequestState {
  readonly pending: boolean;
  readonly failure: Failure | undefined;
}

const IDLE: RequestState = { pending: false, failure: undefined };

export function useRequest() {
  const [state, setState] = useState<RequestState>(IDLE);
  /** Sends `request`; `done` gets the value when it succeeds, `failed` the failure if not. */
  const run = useCallback(
    <T>(
      request: () => Promise<RestResult<T>>,
      done: (value: T) => void,
      failed?: (failure: Failure) => void,
    ) => {
      setState({ pending: true, failure: undefined });
      const settle = (result: RestResult<T>) => {
        if (result.ok) {
          setState(IDLE);
          done(result.value);
        } else {
          const { ok: _, ...failure } = result;
          setState({ pending: false, failure });
          failed?.(failure);
        }
      };
      request().then(settle, () => settle({ ok: false, reason: 'unexpected' }));
    },
    [],
  );
  /** Forgets the last failure. */
  const reset = useCallback(() => setState(IDLE), []);
  return { ...state, run, reset };
}

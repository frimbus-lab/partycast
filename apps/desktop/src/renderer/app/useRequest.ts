// Async work started from a form or a button, for the component that shows it: whether
// it is under way, and, for a request, why the last one was refused. Work that settles
// after its component has gone sets no state; whoever asked still hears how it went.
//
// - useRequest: a call whose failures are values (rest.ts, the bridge). One that rejects
//   anyway reads as `unexpected`.
// - usePending: any other call, which says itself what its answer means.
// - useRunning: the same where several things share one owner, and which one is running
//   matters: the device being changed, the action under way.
//
// Nothing here refuses a second call while one runs: the control that starts the work is
// disabled meanwhile. If one starts anyway, the first to settle ends the wait.

import { useCallback, useEffect, useRef, useState } from 'react';

import type { Result } from '../../shared/servers';
import type { Failure } from '../i18n/failures';

/** State that a late answer cannot set once its component is gone. */
function useStateWhileMounted<S>(initial: S): readonly [S, (next: S) => void] {
  const [state, setState] = useState(initial);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const set = useCallback((next: S) => {
    if (mounted.current) {
      setState(next);
    }
  }, []);
  return [state, set];
}

export interface RequestState {
  readonly pending: boolean;
  readonly failure: Failure | undefined;
}

const IDLE: RequestState = { pending: false, failure: undefined };

export function useRequest() {
  const [state, setState] = useStateWhileMounted(IDLE);
  /** Sends `request`; `done` gets the value when it succeeds, `failed` the failure if not. */
  const run = useCallback(
    <T>(
      request: () => Promise<Result<T>>,
      done: (value: T) => void,
      failed?: (failure: Failure) => void,
    ) => {
      setState({ pending: true, failure: undefined });
      const settle = (result: Result<T>) => {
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
    [setState],
  );
  /** Forgets the last failure. */
  const reset = useCallback(() => setState(IDLE), [setState]);
  return { ...state, run, reset };
}

const rethrow = (error: unknown): never => {
  throw error;
};

export function useRunning<K>() {
  const [running, setRunning] = useStateWhileMounted<K | undefined>(undefined);
  /**
   * Runs `work` as `key`; `done` gets what it came to, `failed` why it rejected. Work that
   * can reject needs `failed`. The promise settles once either has heard.
   */
  const run = useCallback(
    <T>(
      key: K,
      work: () => Promise<T>,
      done: (value: T) => void,
      failed: (error: unknown) => void = rethrow,
    ): Promise<void> => {
      setRunning(key);
      const ended =
        <A>(hear: (answer: A) => void) =>
        (answer: A) => {
          setRunning(undefined);
          hear(answer);
        };
      return work().then(ended(done), ended(failed));
    },
    [setRunning],
  );
  return { running, run };
}

export function usePending() {
  const { running, run } = useRunning<true>();
  const start = useCallback(
    <T>(work: () => Promise<T>, done: (value: T) => void, failed?: (error: unknown) => void) =>
      void run(true, work, done, failed),
    [run],
  );
  return { pending: running === true, run: start };
}

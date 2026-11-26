// The overlay of one channel's pending changes (`optimistic.ts`), kept in step with the
// requests' answers and the channel's realtime events.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Clock, TimerHandle } from '../../connection/ports';
import type { RestResult } from '../../connection/rest';
import type { ServerConnection } from '../../store/server-connection';
import { liveEvent } from '../live';
import {
  type Change,
  confirmed,
  dropped,
  emptyOverlay,
  type Overlay,
  observed,
  started,
} from './optimistic';

/** How long an accepted change shows while no event has shown it applied. */
export const CONFIRM_GRACE_MS = 5_000;

export type Failure = Exclude<RestResult<never>, { ok: true }>;

export interface OverlayModel {
  readonly overlay: Overlay;
  /**
   * Shows `change` to message `messageId` at once and sends `request`; a refusal drops the
   * change again and is passed to `failed`.
   */
  run(
    messageId: number,
    change: Change,
    request: () => Promise<RestResult<unknown>>,
    failed: (failure: Failure) => void,
  ): void;
}

export interface OverlaySource {
  readonly connection: ServerConnection;
  readonly channelId: number;
  readonly clock: Clock;
}

export function useOverlay({ connection, channelId, clock }: OverlaySource): OverlayModel {
  const [overlay, setOverlay] = useState<Overlay>(emptyOverlay);
  const timers = useTimers(clock);
  const counter = useRef(0);
  useObserved(connection, channelId, setOverlay);
  const run = useCallback<OverlayModel['run']>(
    (messageId, change, request, failed) => {
      counter.current += 1;
      const key = counter.current;
      setOverlay((now) => started(now, key, messageId, change));
      const settle = (result: RestResult<unknown>) => {
        if (!result.ok) {
          setOverlay((now) => dropped(now, key));
          failed(result);
          return;
        }
        setOverlay((now) => confirmed(now, key));
        if (change.kind !== 'delete') {
          timers.after(CONFIRM_GRACE_MS, () => setOverlay((now) => dropped(now, key)));
        }
      };
      request().then(settle, () => settle({ ok: false, reason: 'unexpected' }));
    },
    [timers],
  );
  return useMemo(() => ({ overlay, run }), [overlay, run]);
}

/** Lets go of accepted changes as the channel's realtime events show them applied. */
function useObserved(
  connection: ServerConnection,
  channelId: number,
  setOverlay: (change: (overlay: Overlay) => Overlay) => void,
) {
  useEffect(
    () =>
      connection.onFrame((frame) => {
        const event = liveEvent(frame, channelId);
        if (event) {
          setOverlay((now) => observed(now, event, connection.getState().me?.id));
        }
      }),
    [connection, channelId, setOverlay],
  );
}

/** Timers on the clock port, all cleared when the view unmounts. */
function useTimers(clock: Clock) {
  const handles = useRef(new Set<TimerHandle>());
  useEffect(
    () => () => {
      for (const handle of handles.current) {
        clock.clearTimeout(handle);
      }
      handles.current.clear();
    },
    [clock],
  );
  return useMemo(
    () => ({
      after: (ms: number, callback: () => void) => {
        const handle = clock.setTimeout(() => {
          handles.current.delete(handle);
          callback();
        }, ms);
        handles.current.add(handle);
      },
    }),
    [clock],
  );
}

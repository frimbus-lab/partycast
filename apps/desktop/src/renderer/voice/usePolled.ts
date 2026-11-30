// A value measured again every two seconds while `active`, as the voice statistics and the
// statistics of the videos watched are; `initial` while inactive or not yet measured.

import { useEffect, useRef, useState } from 'react';

import { useServices } from '../app/services';
import type { Clock } from '../connection/ports';

/** How often statistics are measured while they show. */
export const STATS_INTERVAL_MS = 2_000;

export function usePolled<T>(active: boolean, measure: () => Promise<T>, initial: T): T {
  const { clock } = useServices();
  const [value, setValue] = useState(initial);
  // `measure` changes identity on each render; the loop calls the latest.
  const latest = useRef(measure);
  latest.current = measure;
  useEffect(() => {
    if (!active) {
      setValue(initial);
      return;
    }
    return poll(clock, () => latest.current(), setValue);
  }, [clock, active, initial]);
  return value;
}

/** Calls `measure` now and two seconds after each answer, until the returned stop. */
function poll<T>(clock: Clock, measure: () => Promise<T>, set: (value: T) => void): () => void {
  let live = true;
  let timer: number | undefined;
  const run = () => {
    measure()
      .then((next) => live && set(next))
      .catch((error: unknown) => console.error('Could not measure', error))
      .finally(() => {
        if (live) {
          timer = clock.setTimeout(run, STATS_INTERVAL_MS);
        }
      });
  };
  run();
  return () => {
    live = false;
    if (timer !== undefined) {
      clock.clearTimeout(timer);
    }
  };
}

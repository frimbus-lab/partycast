// The connection as the views show it (connection/notice.ts), re-rendered when time alone
// changes it. One tracker per connection, shared by the banner, the status line and the
// rail, so they agree and "Reconnected" survives switching channels.

import { useEffect, useReducer } from 'react';

import { useServices } from '../app/services';
import { type ConnectionView, NoticeTracker } from '../connection/notice';
import { useServerState } from '../store/hooks';
import type { ServerConnection } from '../store/server-connection';

const trackers = new WeakMap<ServerConnection, NoticeTracker>();

function trackerFor(connection: ServerConnection): NoticeTracker {
  let tracker = trackers.get(connection);
  if (!tracker) {
    tracker = new NoticeTracker();
    trackers.set(connection, tracker);
  }
  return tracker;
}

export function useConnectionView(connection: ServerConnection): ConnectionView {
  const { clock } = useServices();
  const state = useServerState(connection);
  const view = trackerFor(connection).read(state, clock.now());
  useRerenderAt(view.changesAt);
  return view;
}

/** Renders again at `at` (milliseconds since the epoch), if given. */
export function useRerenderAt(at: number | undefined): void {
  const { clock } = useServices();
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (at === undefined) {
      return;
    }
    const handle = clock.setTimeout(rerender, Math.max(0, at - clock.now()));
    return () => clock.clearTimeout(handle);
  }, [at, clock]);
}

/** The current time, refreshed every `everyMs` while `active`. */
export function useNow(active: boolean, everyMs = 1_000): number {
  const { clock } = useServices();
  const now = clock.now();
  useRerenderAt(active ? now + everyMs - (now % everyMs) : undefined);
  return now;
}

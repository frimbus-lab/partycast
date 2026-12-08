// The sibling API as the renderer calls it over IPC. The renderer is untrusted, so every
// argument is checked here; a malformed one does nothing. It may signal an inbox, which
// only makes the main process read it over its own session, and read and act on notices
// by ref; sharing a server always asks the person in a native dialog first.

import type { HandlersOf } from '../../shared/bridge-contract';
import type { devicesContract } from '../../shared/linked-devices';
import { isOriginText } from '../ipc-args';
import type { SiblingSync } from './service';

/** The calls of `window.partycast.devices` answered here; the rest are the devices'. */
type SiblingCall = 'inbox' | 'notices' | 'retryNotice' | 'dismissNotice' | 'shareServer';

export type SiblingHandlers = ReturnType<typeof siblingHandlers>;

const REF = /^[0-9a-f-]{36}$/;

const isRef = (value: unknown): value is string => typeof value === 'string' && REF.test(value);

export function siblingHandlers(
  sync: Pick<SiblingSync, 'inbox' | 'notices' | 'retry' | 'dismiss' | 'shareServer'>,
) {
  return {
    inbox: (origin) => {
      if (isOriginText(origin)) {
        sync.inbox(origin);
      }
    },
    notices: () => Promise.resolve(sync.notices()),
    retryNotice: (ref) =>
      isRef(ref) ? logged(sync.retry(ref), 'retry an invitation') : Promise.resolve('invalid'),
    dismissNotice: (ref) =>
      isRef(ref) ? logged(sync.dismiss(ref), 'dismiss a notice') : Promise.resolve(false),
    shareServer: (origin) =>
      isOriginText(origin)
        ? logged(sync.shareServer(origin), 'share a server')
        : Promise.resolve('nothing'),
  } satisfies Pick<HandlersOf<typeof devicesContract>, SiblingCall>;
}

/** Logs a failure the service did not foresee, then lets the renderer see the rejection. */
function logged<T>(work: Promise<T>, what: string): Promise<T> {
  return work.catch((error: unknown) => {
    console.error(`Could not ${what}`, error);
    throw error;
  });
}

// The sibling API as the renderer calls it over IPC. The renderer is untrusted, so every
// argument is checked here; a malformed one does nothing. It may signal an inbox, which
// only makes the main process read it over its own session, and read and act on notices
// by ref; sharing a server always asks the person in a native dialog first.

import { isOrigin } from '@partycast/identity';

import type { NoticeRetry, ShareOutcome, SiblingNotice } from '../../shared/sibling-sync';
import type { SiblingSync } from './service';

export interface SiblingHandlers {
  inbox(origin: unknown): void;
  notices(): Promise<SiblingNotice[]>;
  retryNotice(ref: unknown): Promise<NoticeRetry>;
  dismissNotice(ref: unknown): Promise<boolean>;
  shareServer(origin: unknown): Promise<ShareOutcome>;
}

const REF = /^[0-9a-f-]{36}$/;

const isRef = (value: unknown): value is string => typeof value === 'string' && REF.test(value);
const isOriginText = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 2048 && isOrigin(value);

export function siblingHandlers(
  sync: Pick<SiblingSync, 'inbox' | 'notices' | 'retry' | 'dismiss' | 'shareServer'>,
): SiblingHandlers {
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
  };
}

/** Logs a failure the service did not foresee, then lets the renderer see the rejection. */
function logged<T>(work: Promise<T>, what: string): Promise<T> {
  return work.catch((error: unknown) => {
    console.error(`Could not ${what}`, error);
    throw error;
  });
}

// Small checks of values crossing IPC, shared by the main process, the preload and the
// renderer; `api.ts` re-exports them.

import type { ClientStatus } from '@partycast/protocol';

/** Test hooks are allowed only when the main process answers exactly `true`. */
export const testHooksAllowed = (answer: unknown): boolean => answer === true;

/**
 * Why the main process called off a share that was starting (ADR 0036): the person
 * cancelled it in the picker, or the app did not report in time. Sent to the main window,
 * which stops it.
 */
export type ShareAbandoned = 'cancelled' | 'timeout';

export const isShareAbandoned = (value: unknown): value is ShareAbandoned =>
  value === 'cancelled' || value === 'timeout';

/** The statuses a client reports (realtime.md §4); anything else from IPC is dropped. */
export function isClientStatus(value: unknown): value is ClientStatus {
  return value === 'online' || value === 'idle';
}

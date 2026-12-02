// How a share goes after Go live (ADR 0036): the share picker stays open, showing that the
// share is starting, until the app's window reports it live or failed. Every value here
// crosses IPC from an untrusted page, so each has a guard, and a failure is a code from a
// closed set that the picker turns into its own words: a page can never make the picker
// show text of its own. Only the picker's preload loads this at run time; the app's
// preload takes `ShareAbandoned` from api.ts, since sandboxed preloads share no module.

/**
 * Why a share did not start: the system refused the capture (`denied`); the window chosen
 * went away before it could be captured (`sourceGone`); the voice connection dropped
 * (`disconnected`); four members of the channel were already sharing (`full`); or
 * LiveKit could not publish it (`publish`).
 */
export const SHARE_FAILURES = ['denied', 'sourceGone', 'disconnected', 'full', 'publish'] as const;

export type ShareFailure = (typeof SHARE_FAILURES)[number];

export const isShareFailure = (value: unknown): value is ShareFailure =>
  (SHARE_FAILURES as readonly unknown[]).includes(value);

/** Whether choosing again can help after `reason`: not once voice is gone. */
export const canChooseAgain = (reason: ShareFailure): boolean => reason !== 'disconnected';

/** What the app's window reports of the share it started from the person's choice. */
export type ShareSettled =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ShareFailure };

/** What the picker shows after Go live; sent to the picker window alone. */
export type PickerProgress =
  | { readonly state: 'starting' }
  | { readonly state: 'live' }
  | { readonly state: 'failed'; readonly reason: ShareFailure };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Exactly `{ ok: true }`, or `{ ok: false, reason }` with a known reason; nothing more. */
export function isShareSettled(value: unknown): value is ShareSettled {
  if (!isRecord(value)) {
    return false;
  }
  const keys = Object.keys(value).sort().join(',');
  if (value.ok === true) {
    return keys === 'ok';
  }
  return value.ok === false && keys === 'ok,reason' && isShareFailure(value.reason);
}

export function isPickerProgress(value: unknown): value is PickerProgress {
  if (!isRecord(value)) {
    return false;
  }
  if (value.state === 'starting' || value.state === 'live') {
    return true;
  }
  return value.state === 'failed' && isShareFailure(value.reason);
}

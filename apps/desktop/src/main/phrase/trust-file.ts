// The on-disk format of the pending recovery change, `recovery-trust.json` in the profile
// (identity §16.2): public keys, a device id and times, nothing secret.

import { isDeviceId } from '@partycast/identity';

import { isRecovery, type RecoveryKeys } from '../devices/directory-file';

const VERSION = 1;

/** A sibling's change of the phrase that this device does not trust yet. */
export interface PendingChange {
  /** The new public keys; `null` removes the phrase. */
  readonly keys: RecoveryKeys | null;
  /** The device id of the sibling that sent it. */
  readonly from: string;
  /** Its `sentAt`, Unix seconds: a newer message replaces it. */
  readonly sentAt: number;
  /** Unix seconds when it arrived here; it is trusted seven days later. */
  readonly arrivedAt: number;
}

export class UnrecognizedTrustError extends Error {
  override readonly name = 'UnrecognizedTrustError';
}

export function serializeTrust(pending: PendingChange | null): string {
  return `${JSON.stringify({ version: VERSION, pending }, null, 2)}\n`;
}

export function parseTrust(text: string): PendingChange | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new UnrecognizedTrustError('The recovery trust file is not JSON');
  }
  const { version, pending } = isRecord(value) ? value : {};
  if (version !== VERSION || !(pending === null || isPending(pending))) {
    throw new UnrecognizedTrustError('Unrecognized recovery trust file');
  }
  if (pending === null) {
    return null;
  }
  const { keys, from, sentAt, arrivedAt } = pending;
  return { keys: keys && { key: keys.key, boxKey: keys.boxKey }, from, sentAt, arrivedAt };
}

function isPending(value: unknown): value is PendingChange {
  const { keys, from, sentAt, arrivedAt } = isRecord(value) ? value : {};
  return (
    (keys === null || isRecovery(keys)) &&
    typeof from === 'string' &&
    isDeviceId(from) &&
    isWireInteger(sentAt) &&
    isWireInteger(arrivedAt)
  );
}

function isWireInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The on-disk format of the revocation queue, `revocations.json` in the profile.

import { isDeviceId, isFingerprint, isOrigin } from '@partycast/identity';

const VERSION = 1;

/** A revocation the person confirmed that a server has not processed yet (ADR 0031). */
export interface PendingRevocation {
  readonly origin: string;
  /** The server's pinned fingerprint; the server may have been forgotten since. */
  readonly fingerprint: string;
  /** The community's name, for the list. */
  readonly name: string;
  /** The revoked key's id on that server. */
  readonly keyId: number;
  /** The revoked device's name, for the list while the server cannot say it. */
  readonly label: string | null;
  /** The revoked device's id when the directory knows it; `null` for another device. */
  readonly deviceId: string | null;
  /** Whether it revokes this device ("Sign out this device"). */
  readonly self: boolean;
  /** Failed deliveries so far. */
  readonly attempts: number;
  /** Milliseconds since the epoch: when to try again. */
  readonly nextAt: number;
}

/** The queue is not one this version can read: damaged, or from a newer version. */
export class UnrecognizedQueueError extends Error {
  override readonly name = 'UnrecognizedQueueError';
}

export function serializeQueue(pending: readonly PendingRevocation[]): string {
  return `${JSON.stringify({ version: VERSION, pending }, null, 2)}\n`;
}

export function parseQueue(text: string): PendingRevocation[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new UnrecognizedQueueError('The revocation queue is not JSON');
  }
  const { version, pending } = isRecord(value) ? value : {};
  if (version !== VERSION || !Array.isArray(pending) || !pending.every(isPending)) {
    throw new UnrecognizedQueueError('Unrecognized revocation queue');
  }
  return pending.map(pick);
}

function pick(entry: PendingRevocation): PendingRevocation {
  const { origin, fingerprint, name, keyId, label, deviceId, self, attempts, nextAt } = entry;
  return { origin, fingerprint, name, keyId, label, deviceId, self, attempts, nextAt };
}

function isPending(value: unknown): value is PendingRevocation {
  if (!isRecord(value)) {
    return false;
  }
  const { origin, fingerprint, name, keyId, label, deviceId, self, attempts, nextAt } = value;
  return (
    (label === null || typeof label === 'string') &&
    typeof origin === 'string' &&
    isOrigin(origin) &&
    typeof fingerprint === 'string' &&
    isFingerprint(fingerprint) &&
    typeof name === 'string' &&
    [keyId, attempts, nextAt].every(isWireInteger) &&
    (deviceId === null || (typeof deviceId === 'string' && isDeviceId(deviceId))) &&
    typeof self === 'boolean'
  );
}

function isWireInteger(value: unknown): boolean {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

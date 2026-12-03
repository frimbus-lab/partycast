// The on-disk format of the phrase's retry queue, `recovery-queue.json` in the profile:
// what a server has not taken yet, and a digest of the last snapshot written. Public keys
// and server names only; commitments are derived from the keys when a task is delivered,
// and snapshots are sealed afresh from the server list.

import { isFingerprint, isOrigin } from '@partycast/identity';

import { isRecovery, type RecoveryKeys } from '../devices/directory-file';

const VERSION = 1;
const DIGEST = /^[0-9a-f]{64}$/;

interface TaskBase {
  readonly origin: string;
  readonly fingerprint: string;
  /** The community's name, for the list. */
  readonly name: string;
  /** Failed deliveries so far. */
  readonly attempts: number;
  /** Milliseconds since the epoch: when to try again. */
  readonly nextAt: number;
}

export type PhraseTask =
  /** Registers these keys' commitment there, or removes the phrase with `null`. */
  | (TaskBase & { readonly kind: 'commit'; readonly keys: RecoveryKeys | null })
  /** Writes the snapshot there, sealed to the keys trusted when it is delivered. */
  | (TaskBase & { readonly kind: 'snapshot' });

export interface QueueContents {
  readonly tasks: readonly PhraseTask[];
  /** SHA-256 of the keys and server list the snapshots were last written for. */
  readonly snapshot: string | null;
}

export class UnrecognizedPhraseQueueError extends Error {
  override readonly name = 'UnrecognizedPhraseQueueError';
}

export function serializePhraseQueue(contents: QueueContents): string {
  return `${JSON.stringify({ version: VERSION, ...contents }, null, 2)}\n`;
}

export function parsePhraseQueue(text: string): QueueContents {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new UnrecognizedPhraseQueueError('The recovery queue is not JSON');
  }
  const { version, tasks, snapshot } = isRecord(value) ? value : {};
  const valid =
    version === VERSION &&
    Array.isArray(tasks) &&
    tasks.every(isTask) &&
    (snapshot === null || (typeof snapshot === 'string' && DIGEST.test(snapshot)));
  if (!valid) {
    throw new UnrecognizedPhraseQueueError('Unrecognized recovery queue');
  }
  return { tasks: tasks.map(pick), snapshot: snapshot as string | null };
}

function pick(task: PhraseTask): PhraseTask {
  const { origin, fingerprint, name, attempts, nextAt } = task;
  const base = { origin, fingerprint, name, attempts, nextAt };
  if (task.kind === 'snapshot') {
    return { kind: 'snapshot', ...base };
  }
  const keys = task.keys && { key: task.keys.key, boxKey: task.keys.boxKey };
  return { kind: 'commit', ...base, keys };
}

function isTask(value: unknown): value is PhraseTask {
  if (!isRecord(value)) {
    return false;
  }
  const { kind, origin, fingerprint, name, attempts, nextAt, keys } = value;
  const kinds =
    kind === 'snapshot'
      ? keys === undefined
      : kind === 'commit' && (keys === null || isRecovery(keys));
  return (
    kinds &&
    typeof origin === 'string' &&
    isOrigin(origin) &&
    typeof fingerprint === 'string' &&
    isFingerprint(fingerprint) &&
    typeof name === 'string' &&
    isWireInteger(attempts) &&
    isWireInteger(nextAt)
  );
}

function isWireInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

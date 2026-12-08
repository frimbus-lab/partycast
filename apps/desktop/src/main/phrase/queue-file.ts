// The on-disk format of the phrase's retry queue, `recovery-queue.json` in the profile:
// what a server has not taken yet, and a digest of the last snapshot written. Public keys
// and server names only; commitments are derived from the keys when a task is delivered,
// and snapshots are sealed afresh from the server list.

import { z } from 'zod';

import { type RecoveryKeys, recoveryKeys } from '../devices/directory-file';
import { documentFormat } from '../document';
import { fingerprint, origin, wireInteger } from '../document-fields';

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

const base = { origin, fingerprint, name: z.string(), attempts: wireInteger, nextAt: wireInteger };

const task: z.ZodType<PhraseTask> = z.discriminatedUnion('kind', [
  // A snapshot names no keys: one that does is not a task this version wrote.
  z.object({ kind: z.literal('snapshot'), ...base, keys: z.undefined().exactOptional() }),
  z.object({ kind: z.literal('commit'), ...base, keys: recoveryKeys.nullable() }),
]);

/** `recovery-queue.json`. */
export const phraseQueueFile = documentFormat<QueueContents>({
  name: 'recovery queue',
  version: 1,
  schema: z.object({
    tasks: z.array(task),
    snapshot: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
  }),
});

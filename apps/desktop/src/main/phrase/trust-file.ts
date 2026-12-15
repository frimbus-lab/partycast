// The on-disk format of the pending recovery change, `recovery-trust.json` in the profile
// (identity §16.2): public keys, a device id and times, nothing secret.

import { z } from 'zod';

import { type RecoveryKeys, recoveryKeys } from '../devices/directory-file';
import { documentFormat } from '../document';
import { deviceId, wireInteger } from '../document-fields';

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

const pending: z.ZodType<PendingChange> = z.object({
  keys: recoveryKeys.nullable(),
  from: deviceId,
  sentAt: wireInteger,
  arrivedAt: wireInteger,
});

/** `recovery-trust.json`. */
export const trustFile = documentFormat<{ readonly pending: PendingChange | null }>({
  name: 'recovery trust',
  version: 1,
  schema: z.object({ pending: pending.nullable() }),
});

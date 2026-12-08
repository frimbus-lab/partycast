// The on-disk format of the revocation queue, `revocations.json` in the profile.

import { z } from 'zod';

import { documentFormat } from '../document';
import { deviceId, fingerprint, origin, wireInteger } from '../document-fields';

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

const pending: z.ZodType<PendingRevocation> = z.object({
  origin,
  fingerprint,
  name: z.string(),
  keyId: wireInteger,
  label: z.string().nullable(),
  deviceId: deviceId.nullable(),
  self: z.boolean(),
  attempts: wireInteger,
  nextAt: wireInteger,
});

export const revocationsFile = documentFormat<{ readonly pending: readonly PendingRevocation[] }>({
  name: 'revocation queue',
  version: 1,
  schema: z.object({ pending: z.array(pending) }),
});

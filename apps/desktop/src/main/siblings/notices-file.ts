// The on-disk format of the sibling notices, `sibling-notices.json` in the profile: device
// invitations siblings sent that this device has not redeemed yet, and servers siblings
// left. An invitation's code is a bearer secret, so it is kept sealed to this device's
// own sibling box key (`sibling-keys.ts`): the file alone cannot enroll anyone.

import { z } from 'zod';

import type { InvitationStatus } from '../../shared/sibling-sync';
import { documentFormat } from '../document';
import { base64url, deviceId, fingerprint, origin, wireInteger } from '../document-fields';
import { keyMatches } from '../servers/registry';

const MAX_NAME = 256;
const MAX_SEALED_CODE = 256;

const INVITATION_STATUSES: readonly InvitationStatus[] = [
  'unreachable',
  'keyInUse',
  'pinConflict',
  'unsupported',
  'expired',
  'failed',
];

interface NoticeBase {
  readonly ref: string;
  /** The sibling's device id. */
  readonly from: string;
  readonly origin: string;
  readonly fingerprint: string;
  /** The community's name. */
  readonly name: string;
}

export interface StoredInvitation extends NoticeBase {
  readonly kind: 'invitation';
  /** The server's key, whose fingerprint is `fingerprint`. */
  readonly key: string;
  /** The code sealed to this device; `null` once it can no longer be used. */
  readonly sealedCode: string | null;
  /** Unix seconds. */
  readonly expiresAt: number;
  /** The sender's key id there, to record once this device joins. */
  readonly senderKeyId: number | null;
  readonly status: InvitationStatus;
  /** Failed tries so far, and when to try again (milliseconds since the epoch). */
  readonly attempts: number;
  readonly nextAt: number;
}

export interface StoredLeft extends NoticeBase {
  readonly kind: 'left';
  /** Unix seconds. */
  readonly at: number;
}

export type StoredNotice = StoredInvitation | StoredLeft;

const base = {
  ref: z.string().regex(/^[0-9a-f-]{36}$/),
  from: deviceId,
  origin,
  fingerprint,
  name: z.string().max(MAX_NAME),
};

const invitation = z
  .object({
    kind: z.literal('invitation'),
    ...base,
    key: z.string(),
    sealedCode: base64url.max(MAX_SEALED_CODE).nullable(),
    expiresAt: wireInteger,
    senderKeyId: wireInteger.nullable(),
    status: z.enum(INVITATION_STATUSES),
    attempts: wireInteger,
    nextAt: wireInteger,
  })
  .refine(({ key, fingerprint: pinned }) => keyMatches(key, pinned), 'not the pinned key');

const notice: z.ZodType<StoredNotice> = z.discriminatedUnion('kind', [
  invitation,
  z.object({ kind: z.literal('left'), ...base, at: wireInteger }),
]);

/** `sibling-notices.json`. */
export const noticesFile = documentFormat<{ readonly notices: readonly StoredNotice[] }>({
  name: 'sibling notices',
  version: 1,
  schema: z.object({ notices: z.array(notice) }),
  compact: true,
});

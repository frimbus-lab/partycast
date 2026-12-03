// The on-disk format of the sibling notices, `sibling-notices.json` in the profile: device
// invitations siblings sent that this device has not redeemed yet, and servers siblings
// left. An invitation's code is a bearer secret, so it is kept sealed to this device's
// own sibling box key (`sibling-keys.ts`): the file alone cannot enroll anyone.

import { isDeviceId, isFingerprint, isOrigin } from '@partycast/identity';

import type { InvitationStatus } from '../../shared/sibling-sync';
import { isRecord } from '../linking/channel';
import { isWireInteger } from '../linking/messages';
import { keyMatches } from '../servers/registry';

const VERSION = 1;
const B64U = /^[A-Za-z0-9_-]+$/;
const REF = /^[0-9a-f-]{36}$/;
const MAX_NAME = 256;
const MAX_SEALED_CODE = 256;

export const INVITATION_STATUSES: readonly InvitationStatus[] = [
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

export class UnrecognizedNoticesError extends Error {
  override readonly name = 'UnrecognizedNoticesError';
}

export function serializeNotices(notices: readonly StoredNotice[]): string {
  return `${JSON.stringify({ version: VERSION, notices })}\n`;
}

export function parseNotices(text: string): StoredNotice[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new UnrecognizedNoticesError('The sibling notices are not JSON');
  }
  const { version, notices } = isRecord(value) ? value : {};
  const parsed = Array.isArray(notices) ? notices.map(parseNotice) : [];
  if (version !== VERSION || !Array.isArray(notices) || parsed.includes(undefined)) {
    throw new UnrecognizedNoticesError('Unrecognized sibling notices');
  }
  return parsed as StoredNotice[];
}

function parseNotice(value: unknown): StoredNotice | undefined {
  const fields = isRecord(value) ? value : {};
  const base = parseBase(fields);
  if (!base) {
    return undefined;
  }
  if (fields.kind === 'left') {
    return isWireInteger(fields.at) ? { kind: 'left', ...base, at: fields.at } : undefined;
  }
  return fields.kind === 'invitation' ? parseInvitation(base, fields) : undefined;
}

function parseBase(fields: Record<string, unknown>): NoticeBase | undefined {
  const { ref, from, origin, fingerprint, name } = fields;
  const valid =
    typeof ref === 'string' &&
    REF.test(ref) &&
    typeof from === 'string' &&
    isDeviceId(from) &&
    typeof origin === 'string' &&
    isOrigin(origin) &&
    typeof fingerprint === 'string' &&
    isFingerprint(fingerprint) &&
    typeof name === 'string' &&
    name.length <= MAX_NAME;
  return valid ? { ref, from, origin, fingerprint, name } : undefined;
}

function parseInvitation(
  base: NoticeBase,
  fields: Record<string, unknown>,
): StoredInvitation | undefined {
  const { key, sealedCode, expiresAt, senderKeyId, status, attempts, nextAt } = fields;
  const code =
    sealedCode === null ||
    (typeof sealedCode === 'string' &&
      sealedCode.length <= MAX_SEALED_CODE &&
      B64U.test(sealedCode));
  const valid =
    typeof key === 'string' &&
    keyMatches(key, base.fingerprint) &&
    code &&
    (senderKeyId === null || isWireInteger(senderKeyId)) &&
    INVITATION_STATUSES.includes(status as InvitationStatus) &&
    [expiresAt, attempts, nextAt].every(isWireInteger);
  if (!valid) {
    return undefined;
  }
  return {
    kind: 'invitation',
    ...base,
    key,
    sealedCode: sealedCode as string | null,
    expiresAt: expiresAt as number,
    senderKeyId: senderKeyId as number | null,
    status: status as InvitationStatus,
    attempts: attempts as number,
    nextAt: nextAt as number,
  };
}

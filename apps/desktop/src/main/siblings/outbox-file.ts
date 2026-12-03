// The on-disk format of the sibling outbox, `sibling-outbox.json` in the profile. It holds
// only sealed messages, which no one but their recipient can open, and where to post them.

import { isDeviceId, isFingerprint, isOrigin } from '@partycast/identity';

import { isRecord } from '../linking/channel';
import { isWireInteger } from '../linking/messages';
import { MAX_SEALED_TEXT } from './wire';

const VERSION = 1;
const B64U = /^[A-Za-z0-9_-]+$/;

/** One sealed message waiting to be posted on one server. */
export interface Posting {
  /** The message's id (identity §16), the same on every server it is posted on. */
  readonly id: string;
  /** The recipient's device id; its key id there is read from the directory when posting. */
  readonly to: string;
  readonly origin: string;
  readonly fingerprint: string;
  /** `b64u(sealed)`, sealed for this server. */
  readonly sealed: string;
  /** Milliseconds since the epoch: when it was first queued. */
  readonly createdAt: number;
  /** Failed posts so far. */
  readonly attempts: number;
  /** How many of those the inbox was full. */
  readonly full: number;
  /** Milliseconds since the epoch: when to post it next. */
  readonly nextAt: number;
}

/** The outbox is not one this version can read: damaged, or from a newer version. */
export class UnrecognizedOutboxError extends Error {
  override readonly name = 'UnrecognizedOutboxError';
}

export function serializeOutbox(postings: readonly Posting[]): string {
  return `${JSON.stringify({ version: VERSION, postings })}\n`;
}

export function parseOutbox(text: string): Posting[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new UnrecognizedOutboxError('The sibling outbox is not JSON');
  }
  const { version, postings } = isRecord(value) ? value : {};
  if (version !== VERSION || !Array.isArray(postings) || !postings.every(isPosting)) {
    throw new UnrecognizedOutboxError('Unrecognized sibling outbox');
  }
  return postings.map(pick);
}

function pick(posting: Posting): Posting {
  const { id, to, origin, fingerprint, sealed, createdAt, attempts, full, nextAt } = posting;
  return { id, to, origin, fingerprint, sealed, createdAt, attempts, full, nextAt };
}

function isPosting(value: unknown): value is Posting {
  if (!isRecord(value)) {
    return false;
  }
  const { id, to, origin, fingerprint, sealed, createdAt, attempts, full, nextAt } = value;
  return (
    typeof id === 'string' &&
    B64U.test(id) &&
    id.length === 22 &&
    typeof to === 'string' &&
    isDeviceId(to) &&
    typeof origin === 'string' &&
    isOrigin(origin) &&
    typeof fingerprint === 'string' &&
    isFingerprint(fingerprint) &&
    typeof sealed === 'string' &&
    sealed.length <= MAX_SEALED_TEXT &&
    B64U.test(sealed) &&
    [createdAt, attempts, full, nextAt].every(isWireInteger)
  );
}

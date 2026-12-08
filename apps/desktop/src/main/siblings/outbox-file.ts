// The on-disk format of the sibling outbox, `sibling-outbox.json` in the profile. It holds
// only sealed messages, which no one but their recipient can open, and where to post them.

import { z } from 'zod';

import { documentFormat } from '../document';
import { base64url, deviceId, fingerprint, origin, wireInteger } from '../document-fields';
import { MAX_SEALED_TEXT } from './wire';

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

const posting: z.ZodType<Posting> = z.object({
  id: base64url.length(22),
  to: deviceId,
  origin,
  fingerprint,
  sealed: base64url.max(MAX_SEALED_TEXT),
  createdAt: wireInteger,
  attempts: wireInteger,
  full: wireInteger,
  nextAt: wireInteger,
});

/** `sibling-outbox.json`. */
export const outboxFile = documentFormat<{ readonly postings: readonly Posting[] }>({
  name: 'sibling outbox',
  version: 1,
  schema: z.object({ postings: z.array(posting) }),
  compact: true,
});

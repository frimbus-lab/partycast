// The values several of the profile's documents share, as zod schemas (`document.ts`).

import { isDeviceId, isFingerprint, isOrigin } from '@partycast/identity';
import { z } from 'zod';

/** A count, an id or a time as the wire carries it: a safe integer, never negative. */
export const wireInteger = z.int().min(0);

/** A canonical server origin (identity §2). */
export const origin = z.string().refine(isOrigin);

/** A server's fingerprint, `pc1-…`. */
export const fingerprint = z.string().refine(isFingerprint);

/** A device id, `b64u` of 16 bytes (identity §11). */
export const deviceId = z.string().refine(isDeviceId);

/** Unpadded base64url text, not empty. */
export const base64url = z.string().regex(/^[A-Za-z0-9_-]+$/);

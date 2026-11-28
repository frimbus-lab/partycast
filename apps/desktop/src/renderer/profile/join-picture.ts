// The picture chosen for a server when joining it (ADR 0016, profiles.md §4): sent once
// the server is joined, by ProfileSync in the server's lane. A server that refuses the
// picture itself leaves the field to the default; any other failure is tried again.

import type { RestResult } from '../connection/rest';
import type { ServerConnection } from '../store/server-connection';
import { pngBlob, updateMe, uploadPicture } from './api';

/** Tries at sending a chosen picture before the person is told it was not sent. */
export const MAX_PICTURE_TRIES = 5;

/** Answers that will not change however often the picture is sent. */
const REFUSED = new Set(['invalid_image', 'too_many_uploads']);

/** How sending ended: sent, refused for good, worth trying again, or no longer wanted. */
export type ChosenOutcome = 'sent' | 'refused' | 'retry' | 'stopped';

const unreachable = (): RestResult<never> => ({ ok: false, reason: 'unreachable' });

/** Uploads `png` and shows it, checking before each request that it is still wanted. */
export async function sendChosenPicture(
  connection: ServerConnection,
  png: Uint8Array,
  wanted: () => boolean,
): Promise<ChosenOutcome> {
  if (!wanted()) {
    return 'stopped';
  }
  const uploaded = await uploadPicture(connection.rest, pngBlob(png)).catch(unreachable);
  if (uploaded.ok && !wanted()) {
    return 'stopped';
  }
  const shown = uploaded.ok
    ? await updateMe(connection.rest, { avatar: uploaded.value }).catch(unreachable)
    : uploaded;
  if (shown.ok) {
    return 'sent';
  }
  return REFUSED.has(shown.reason) ? 'refused' : 'retry';
}

// Saving a file sent with a message (ADR 0025). The renderer is untrusted, so it only
// asks: the main process checks that the server is one this device joined, sanitizes
// the name, lets the person choose where the file goes in a native dialog, and streams
// it there from the server through the app's session, which the network allowlist
// guards. The file is written beside the chosen path under a temporary name and moved
// into place once complete. Nothing is ever opened or run.

import { open, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { API_V1 } from '@partycast/protocol';

import { isSaveAttachment } from '../../shared/attachments';
import { sanitizeFileName } from '../../shared/file-name';
import type { Result } from '../../shared/servers';
import { failure, success } from '../servers/result';

/** Larger downloads stop: no host may allow files this large (ADR 0025). */
export const MAX_SAVE_BYTES = 4 * 1024 ** 3;

export interface SavePorts {
  /** Whether this device joined the server at `origin`. */
  joined(origin: string): boolean;
  /** Asks where to save `name`; `undefined` if the person cancelled. */
  choosePath(name: string): Promise<string | undefined>;
  /** `GET` through the app's session. */
  fetch(url: string, init: { headers: Record<string, string> }): Promise<Response>;
}

/** Saves the attachment the renderer names, if it may; resolves how it went. */
export async function saveAttachment(
  request: unknown,
  ports: SavePorts,
  maxBytes = MAX_SAVE_BYTES,
): Promise<Result<null>> {
  if (!isSaveAttachment(request) || !ports.joined(request.origin)) {
    return failure('invalid_request');
  }
  const path = await ports.choosePath(sanitizeFileName(request.name));
  if (path === undefined) {
    return failure('cancelled');
  }
  const url = `${request.origin}${API_V1}/attachments/${request.id}`;
  let response: Response;
  try {
    response = await ports.fetch(url, { headers: { authorization: `Bearer ${request.token}` } });
  } catch {
    return failure('unreachable');
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    return failure(response.status === 404 ? 'not_found' : 'unexpected');
  }
  return write(response.body, path, maxBytes);
}

/** Writes `body` to a temporary file beside `path`, then moves it there. */
async function write(
  body: ReadableStream<Uint8Array>,
  path: string,
  maxBytes: number,
): Promise<Result<null>> {
  const temporary = join(dirname(path), `.${basename(path)}.partycast-download`);
  try {
    const handle = await open(temporary, 'w', 0o600);
    try {
      await copy(body, handle, maxBytes);
    } finally {
      await handle.close();
    }
    await rename(temporary, path);
    return success(null);
  } catch (error) {
    console.error('Could not save a file', error);
    await rm(temporary, { force: true }).catch(() => undefined);
    await body.cancel().catch(() => undefined);
    return failure('unexpected');
  }
}

async function copy(
  body: ReadableStream<Uint8Array>,
  handle: { write(bytes: Uint8Array): Promise<unknown> },
  maxBytes: number,
): Promise<void> {
  let written = 0;
  for await (const chunk of body) {
    written += chunk.byteLength;
    if (written > maxBytes) {
      throw new RangeError('The file is larger than any server allows');
    }
    await handle.write(chunk);
  }
}

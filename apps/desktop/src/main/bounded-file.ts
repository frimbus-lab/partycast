// Reading a file the person picked, never more than a limit: one byte past it is enough
// to know the file is too large, however large it is. Only a regular file is read: a pipe
// or a device could block or never end.

import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

/** Opening does not wait for a writer when the path is a pipe; Windows has no such flag. */
const NO_WAIT = constants.O_NONBLOCK ?? 0;

export async function readBounded(
  path: string,
  maxBytes: number,
): Promise<Uint8Array | 'tooLarge'> {
  const handle = await open(path, constants.O_RDONLY | NO_WAIT);
  try {
    if (!(await handle.stat()).isFile()) {
      throw new TypeError('Not a regular file');
    }
    const buffer = new Uint8Array(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) {
        break;
      }
      length += bytesRead;
    }
    // A copy, so the larger buffer is not kept alive with the bytes.
    return length > maxBytes ? 'tooLarge' : buffer.slice(0, length);
  } finally {
    await handle.close();
  }
}

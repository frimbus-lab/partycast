// Reading a file the person picked, never more than a limit: one byte past it is enough
// to know the file is too large, however large it is.

import { open } from 'node:fs/promises';

export async function readBounded(
  path: string,
  maxBytes: number,
): Promise<Uint8Array | 'tooLarge'> {
  const handle = await open(path, 'r');
  try {
    const buffer = new Uint8Array(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) {
        break;
      }
      length += bytesRead;
    }
    return length > maxBytes ? 'tooLarge' : buffer.subarray(0, length);
  } finally {
    await handle.close();
  }
}

// Files in the user's profile that only its owner may read: the device seed, the
// server registry and the default profile picture.

import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

/** The contents of `file`, or `undefined` if it does not exist. Other errors throw. */
export function readOptionalFile(file: string): Promise<string | undefined> {
  return unlessMissing(readFile(file, 'utf8'));
}

/** The bytes of `file`, or `undefined` if it does not exist. Other errors throw. */
export function readOptionalBytes(file: string): Promise<Uint8Array | undefined> {
  return unlessMissing(readFile(file).then((bytes) => new Uint8Array(bytes)));
}

async function unlessMissing<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/**
 * Replaces `file` with `text` atomically and durably, readable only by its owner, creating
 * its directory (also owner-only) if needed. The new contents reach the disk before the
 * rename, and the rename before this returns, so a crash or power loss leaves either the
 * old file or the new one, never an empty or partial one.
 */
export async function writePrivateFile(file: string, text: string | Uint8Array): Promise<void> {
  const directory = dirname(file);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp`;
  // A temporary file left by a crash may have other permissions; never reuse it.
  await rm(temporary, { force: true });
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, file);
  await syncDirectory(directory);
}

/** Makes a rename in `directory` durable. Windows cannot open a directory, nor needs to. */
async function syncDirectory(directory: string): Promise<void> {
  if (process.platform === 'win32') {
    return;
  }
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

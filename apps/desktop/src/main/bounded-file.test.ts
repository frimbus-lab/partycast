import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readBounded } from './bounded-file';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partycast-bounded-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('readBounded', () => {
  it('reads a file up to the limit, and says when it is larger', async () => {
    const file = join(dir, 'picture');
    await writeFile(file, new Uint8Array([1, 2, 3]));
    const read = await readBounded(file, 3);
    expect(read).toEqual(new Uint8Array([1, 2, 3]));
    expect((read as Uint8Array).buffer.byteLength).toBe(3);
    expect(await readBounded(file, 2)).toBe('tooLarge');
  });

  it('reads only regular files', async () => {
    await expect(readBounded(dir, 10)).rejects.toThrow();
    if (process.platform !== 'win32') {
      const pipe = join(dir, 'pipe');
      execFileSync('mkfifo', [pipe]);
      // A pipe with no writer would block a plain open forever.
      await expect(readBounded(pipe, 10)).rejects.toThrow('Not a regular file');
    }
  });
});

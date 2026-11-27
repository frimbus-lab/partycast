import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readOptionalBytes, readOptionalFile, writePrivateFile } from './private-file';

const posix = process.platform !== 'win32';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partycast-private-file-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('readOptionalFile', () => {
  it('reads a file, or returns undefined when there is none', async () => {
    const file = join(dir, 'a.json');
    expect(await readOptionalFile(file)).toBeUndefined();
    await writeFile(file, 'text');
    expect(await readOptionalFile(file)).toBe('text');
  });

  it('throws other errors, such as reading a directory', async () => {
    await expect(readOptionalFile(dir)).rejects.toThrow();
    await expect(readOptionalBytes(dir)).rejects.toThrow();
  });

  it('reads bytes too', async () => {
    const file = join(dir, 'a.png');
    expect(await readOptionalBytes(file)).toBeUndefined();
    await writeFile(file, new Uint8Array([1, 2]));
    expect(await readOptionalBytes(file)).toEqual(new Uint8Array([1, 2]));
  });
});

describe('writePrivateFile', () => {
  it('creates the directory and replaces the file, leaving no temporary file', async () => {
    const file = join(dir, 'profile', 'servers.json');
    await writePrivateFile(file, 'first');
    await writePrivateFile(file, 'second');
    expect(await readOptionalFile(file)).toBe('second');
    expect(await readdir(join(dir, 'profile'))).toEqual(['servers.json']);
  });

  it.runIf(posix)('makes the file and its new directory owner-only', async () => {
    const file = join(dir, 'profile', 'servers.json');
    await writePrivateFile(file, 'text');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, 'profile'))).mode & 0o777).toBe(0o700);
  });

  it.runIf(posix)('never reuses a temporary file a crash left behind', async () => {
    const file = join(dir, 'servers.json');
    await writeFile(`${file}.tmp`, 'stale', { mode: 0o644 });
    await writePrivateFile(file, 'fresh');
    expect(await readOptionalFile(file)).toBe('fresh');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readdir(dir)).toEqual(['servers.json']);
  });
});

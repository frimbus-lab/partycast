import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAIN_LOG, OLD_LOG, teeToLog } from './log-file';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partycast-logs-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const at = new Date('2026-11-26T12:00:00Z');

function writer() {
  return { warn: vi.fn(), error: vi.fn() };
}

describe('the main log', () => {
  it('keeps every warning and error, in order, with the time and level', async () => {
    const target = writer();
    const { warn, error } = target;
    const file = join(dir, 'logs', MAIN_LOG);
    const flushed = teeToLog(target, { file, maxBytes: 10_000, now: () => at });
    target.warn('Settings file %s', 'unreadable');
    target.error('Failed', new Error('boom'));
    await flushed();
    expect(warn).toHaveBeenCalledWith('Settings file %s', 'unreadable');
    expect(error).toHaveBeenCalledTimes(1);
    const lines = (await readFile(file, 'utf8')).split('\n');
    expect(lines[0]).toBe('2026-11-26T12:00:00.000Z WARN Settings file unreadable');
    expect(lines[1]).toMatch(/^2026-11-26T12:00:00\.000Z ERROR Failed Error: boom/);
    if (process.platform !== 'win32') {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    }
  });

  it('starts over past its size limit, keeping the previous log', async () => {
    const target = writer();
    const file = join(dir, MAIN_LOG);
    const flushed = teeToLog(target, { file, maxBytes: 100, now: () => at });
    target.warn('a'.repeat(60));
    target.warn('b'.repeat(60));
    await flushed();
    expect((await readdir(dir)).sort()).toEqual([MAIN_LOG, OLD_LOG]);
    expect(await readFile(join(dir, OLD_LOG), 'utf8')).toContain('a'.repeat(60));
    expect(await readFile(file, 'utf8')).toContain('b'.repeat(60));
  });

  it('counts the limit in bytes, not characters', async () => {
    const target = writer();
    const file = join(dir, MAIN_LOG);
    const flushed = teeToLog(target, { file, maxBytes: 100, now: () => at });
    // Each line is 49 characters but 67 bytes: two fit in 100 characters, not in 100 bytes.
    target.warn('é'.repeat(18));
    target.warn('ü'.repeat(18));
    await flushed();
    expect((await readdir(dir)).sort()).toEqual([MAIN_LOG, OLD_LOG]);
  });

  it('goes on logging to the console when the file cannot be written', async () => {
    const target = writer();
    const { warn } = target;
    const flushed = teeToLog(target, {
      file: join(dir, 'missing', '\0'),
      maxBytes: 100,
      now: () => at,
    });
    target.warn('still shown');
    await flushed();
    expect(warn).toHaveBeenCalledWith('still shown');
  });
});

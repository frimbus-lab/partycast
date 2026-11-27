import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/settings';
import { serializeDocument } from './document';
import { openSettings, SETTINGS_FILE } from './setup';

const posix = process.platform !== 'win32';
let profile: string;

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'partycast-settings-'));
});

afterEach(async () => {
  await rm(profile, { recursive: true, force: true });
});

describe('the settings file', () => {
  it('is written atomically on the first change and read back on the next start', async () => {
    const store = await openSettings(profile);
    expect(await readdir(profile)).toEqual([]);
    await store.change({ locale: 'pt-BR' });
    expect(await readdir(profile)).toEqual([SETTINGS_FILE]);
    expect((await openSettings(profile)).get().locale).toBe('pt-BR');
  });

  it.runIf(posix)('is owner-only, and so is the copy of a corrupt one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const file = join(profile, SETTINGS_FILE);
    await writeFile(file, 'corrupt', { mode: 0o600 });
    await writeFile(`${file}.bak`, 'older', { mode: 0o644 });
    const store = await openSettings(profile);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(await readFile(`${file}.bak`, 'utf8')).toBe('corrupt');
    expect(await readFile(file, 'utf8')).toBe(serializeDocument(DEFAULT_SETTINGS));
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(`${file}.bak`)).mode & 0o777).toBe(0o600);
  });
});

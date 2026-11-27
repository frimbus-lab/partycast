import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_PICTURE_BYTES, MAX_SOURCE_BYTES } from '../../shared/profile';
import { readBounded } from '../bounded-file';
import { SettingsStore } from '../settings/store';
import { jpegHeader, pngHeader } from '../test-support/pictures';
import { memoryStorage } from '../test-support/settings';
import { type ProfilePorts, profileHandlers, tidyPictures } from './handlers';
import { checkSource, pictureFiles } from './pictures';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partycast-profile-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function setup() {
  const settings = await SettingsStore.load(memoryStorage().storage);
  const pickFile = vi.fn<ProfilePorts['pickFile']>(() => Promise.resolve(undefined));
  const ports = { files: pictureFiles(dir), settings, pickFile, readFile: readBounded };
  return { settings, pickFile, handlers: profileHandlers(ports) };
}

describe('picking a picture', () => {
  it('hands the renderer a picture file only after checking its header', async () => {
    const { pickFile, handlers } = await setup();
    const cases: [Uint8Array, unknown][] = [
      [jpegHeader(1200, 900), { ok: true, type: 'image/jpeg' }],
      [pngHeader(5000, 10), { ok: false, problem: 'tooLarge' }],
      [new TextEncoder().encode('GIF89a'), { ok: false, problem: 'notPicture' }],
      [pngHeader(10, 10, MAX_SOURCE_BYTES), { ok: false, problem: 'tooLarge' }],
    ];
    for (const [bytes, expected] of cases) {
      const file = join(dir, 'picked');
      await writeFile(file, bytes);
      pickFile.mockResolvedValueOnce(file);
      expect(await handlers.pickPicture()).toMatchObject(expected as object);
    }
    expect(await handlers.pickPicture()).toEqual({ ok: false, problem: 'cancelled' });
  });
});

describe('the default picture', () => {
  it('keeps a 512-pixel PNG owner-only, under its digest, and replaces the previous one', async () => {
    const { settings, handlers } = await setup();
    const first = await handlers.setPicture(pngHeader(512, 512));
    const digest = first.profile.picture ?? '';
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await handlers.picture()).toEqual(pngHeader(512, 512));
    if (process.platform !== 'win32') {
      expect((await stat(join(dir, 'profile', `${digest}.png`))).mode & 0o777).toBe(0o600);
    }
    await handlers.setPicture(pngHeader(512, 512, 7));
    expect(await readdir(join(dir, 'profile'))).toHaveLength(1);
    expect(settings.get().profile.picture).not.toBe(digest);
    expect((await handlers.removePicture()).profile.picture).toBeNull();
    expect(await readdir(join(dir, 'profile'))).toEqual([]);
    expect(await handlers.picture()).toBeNull();
  });

  it.each([
    ['a JPEG', jpegHeader(512, 512)],
    ['a PNG of another size', pngHeader(256, 256)],
    ['a string', 'data:image/png;base64,AAAA'],
    ['nothing', undefined],
    ['a PNG past the size limit', pngHeader(512, 512, MAX_PICTURE_BYTES)],
  ])('refuses %s as the default picture', async (_, bytes) => {
    const { settings, handlers } = await setup();
    await expect(handlers.setPicture(bytes)).rejects.toThrow(TypeError);
    expect(settings.get().profile.picture).toBeNull();
  });
});

describe('the picture files', () => {
  it('refuses a source past the size limit, and names no file but by digest', async () => {
    expect(checkSource(pngHeader(10, 10, MAX_SOURCE_BYTES))).toEqual({
      ok: false,
      problem: 'tooLarge',
    });
    const files = pictureFiles(dir);
    expect(await files.read('../settings.json')).toBeUndefined();
    expect(await files.read('0'.repeat(64))).toBeUndefined();
    await files.prune(null);
  });

  it('removes, at start, the files a crash left behind', async () => {
    const { settings, handlers } = await setup();
    await handlers.setPicture(pngHeader(512, 512));
    const kept = `${settings.get().profile.picture}.png`;
    await writeFile(join(dir, 'profile', `${'e'.repeat(64)}.png`), pngHeader(512, 512));
    await writeFile(join(dir, 'profile', `${kept}.tmp`), 'half');
    await tidyPictures({ files: pictureFiles(dir), settings });
    expect(await readdir(join(dir, 'profile'))).toEqual([kept]);
  });

  it('keeps every change when pictures are set in quick succession', async () => {
    const { settings, handlers } = await setup();
    const [first, second] = [pngHeader(512, 512), pngHeader(512, 512, 3)];
    await Promise.all([handlers.setPicture(first), handlers.setPicture(second)]);
    expect(await handlers.picture()).toEqual(second);
    const kept = `${settings.get().profile.picture}.png`;
    expect(await readdir(join(dir, 'profile'))).toEqual([kept]);
  });
});

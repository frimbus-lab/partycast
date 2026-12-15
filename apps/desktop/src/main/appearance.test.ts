import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type AppearancePorts, appearanceHandlers } from './appearance';
import { readBounded } from './bounded-file';
import { FontLibrary, MAX_FONTS } from './fonts/library';
import { nameTable, sfntFont, woff2Font } from './test-support/fonts';
import { BASE_THEMES } from './themes/builtins';
import { ThemeLibrary } from './themes/library';

const posix = process.platform !== 'win32';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partycast-appearance-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function setup(files: Record<string, string | Uint8Array> = {}) {
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), content);
  }
  const ports = {
    themes: await ThemeLibrary.load(join(dir, 'themes')),
    fonts: await FontLibrary.load(join(dir, 'fonts')),
    pickFile: vi.fn<AppearancePorts['pickFile']>(() => Promise.resolve(undefined)),
    pickSaveFile: vi.fn<AppearancePorts['pickSaveFile']>(() => Promise.resolve(undefined)),
    readFile: readBounded,
    writeFile: (path: string, text: string) => writeFile(path, text),
    changed: vi.fn<AppearancePorts['changed']>(),
  };
  return { ports, handlers: appearanceHandlers(ports) };
}

const theme = (fields: object) =>
  JSON.stringify({ format: 1, id: 'mine', name: 'Mine', scheme: 'light', ...fields });

describe('importing a theme', () => {
  it('keeps a valid file, reports its contrast, and survives a restart', async () => {
    const { ports, handlers } = await setup({
      'mine.json': theme({ colors: { text: { muted: '#eeeeee' } } }),
    });
    ports.pickFile.mockResolvedValue(join(dir, 'mine.json'));
    const result = await handlers.themes.import();
    expect(result.ok && result.theme.colors.background).toEqual(
      BASE_THEMES.light.colors.background,
    );
    expect(result.ok && result.contrast.map((problem) => problem.foreground)).toContain(
      'text.muted',
    );
    expect(ports.changed).toHaveBeenCalledWith('themes');
    const again = await ThemeLibrary.load(join(dir, 'themes'));
    expect(again.list().find((entry) => entry.theme.id === 'mine')?.builtIn).toBe(false);
    if (posix) {
      expect((await stat(join(dir, 'themes', 'mine.json'))).mode & 0o777).toBe(0o600);
    }
  });

  it('explains a file it cannot use, keeping nothing', async () => {
    const { ports, handlers } = await setup({
      'bad.json': theme({ colors: { text: { normal: 'url(x)' } } }),
      'builtin.json': theme({ id: 'partycast-dark' }),
      'big.json': 'x'.repeat(70_000),
    });
    for (const [name, message] of [
      ['bad.json', 'colors.text.normal'],
      ['builtin.json', 'is a built-in theme'],
      ['big.json', 'larger than 64 KiB'],
    ]) {
      ports.pickFile.mockResolvedValueOnce(join(dir, name ?? ''));
      const result = await handlers.themes.import();
      expect(result.ok ? '' : 'errors' in result && result.errors.join()).toContain(message);
    }
    expect(ports.changed).not.toHaveBeenCalled();
    expect(await readdir(dir)).not.toContain('themes');
  });

  it('does nothing when the person cancels', async () => {
    const { handlers } = await setup();
    expect(await handlers.themes.import()).toEqual({ ok: false, cancelled: true });
  });

  it('removes an imported theme, but never a built-in one', async () => {
    const { ports, handlers } = await setup({ 'mine.json': theme({}) });
    ports.pickFile.mockResolvedValue(join(dir, 'mine.json'));
    await handlers.themes.import();
    expect(await handlers.themes.remove('partycast-dark')).toBe(false);
    expect(await handlers.themes.remove('mine')).toBe(true);
    expect(handlers.themes.list().some((entry) => entry.theme.id === 'mine')).toBe(false);
  });

  it('skips a stored theme that no longer checks out', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { ports } = await setup();
    await writeFile(join(dir, 'broken.json'), 'not json');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(dir, 'themes'));
    await writeFile(join(dir, 'themes', 'broken.json'), 'not json');
    const library = await ThemeLibrary.load(join(dir, 'themes'));
    expect(library.list().every((entry) => entry.builtIn)).toBe(true);
    void ports;
  });
});

describe('the libraries, under concurrent changes and unreadable files', () => {
  it('apply concurrent imports and removals one at a time, losing none', async () => {
    const { ports } = await setup();
    const themes = ['a', 'b', 'c'].map((id) => ports.themes.import(theme({ id, name: id })));
    const fonts = ['One', 'Two', 'Three'].map((name) => ports.fonts.add(sfntFont(nameTable(name))));
    await Promise.all([...themes, ...fonts]);
    const ids = (await Promise.all(fonts)).map((result) => (result.ok ? result.font.id : ''));
    await Promise.all([
      ports.themes.remove('a'),
      ports.fonts.remove(ids[0]),
      ports.themes.import(theme({ id: 'd', name: 'd' })),
    ]);
    const imported = ports.themes
      .list()
      .filter((entry) => !entry.builtIn)
      .map((entry) => entry.theme.id);
    expect(imported.sort()).toEqual(['b', 'c', 'd']);
    expect((await FontLibrary.load(join(dir, 'fonts'))).list().map((font) => font.family)).toEqual([
      'Two',
      'Three',
    ]);
    expect((await readdir(join(dir, 'themes'))).sort()).toEqual(['b.json', 'c.json', 'd.json']);
  });

  it('start without a theme or font list they cannot read, instead of failing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(dir, 'themes', 'folder.json'), { recursive: true });
    await writeFile(join(dir, 'themes', 'ok.json'), theme({ id: 'ok' }));
    await mkdir(join(dir, 'fonts', 'fonts.json'), { recursive: true });
    const themes = await ThemeLibrary.load(join(dir, 'themes'));
    expect(
      themes
        .list()
        .filter((entry) => !entry.builtIn)
        .map((entry) => entry.theme.id),
    ).toEqual(['ok']);
    expect((await FontLibrary.load(join(dir, 'fonts'))).list()).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});

describe('exporting a theme', () => {
  it('writes a valid theme where the person chooses, with the schema to check it', async () => {
    const { ports, handlers } = await setup();
    const path = join(dir, 'out.json');
    ports.pickSaveFile.mockResolvedValue(path);
    expect(await handlers.themes.export(BASE_THEMES.dark)).toBe(true);
    expect(ports.pickSaveFile).toHaveBeenCalledWith('partycast-dark.json');
    const written = JSON.parse(await readFile(path, 'utf8'));
    expect(written.$schema).toMatch(/theme\.schema\.json$/);
    expect(written.colors).toEqual(BASE_THEMES.dark.colors);
  });

  it('refuses anything but a theme, and saves nothing when cancelled', async () => {
    const { handlers } = await setup();
    await expect(handlers.themes.export({ id: 'x', css: 'body{}' })).rejects.toThrow(TypeError);
    expect(await handlers.themes.export(BASE_THEMES.light)).toBe(false);
  });
});

describe('adding a font', () => {
  it('keeps a font under its hash, once, owner-only, and serves only listed fonts', async () => {
    const { ports, handlers } = await setup({ 'inter.woff2': woff2Font(nameTable('Inter')) });
    ports.pickFile.mockResolvedValue(join(dir, 'inter.woff2'));
    const first = await handlers.fonts.import();
    const again = await handlers.fonts.import();
    expect(first).toEqual(again);
    const font = first.ok ? first.font : undefined;
    expect(font).toMatchObject({ family: 'Inter', format: 'woff2' });
    expect(handlers.fonts.list()).toHaveLength(1);
    const file = font && ports.fonts.file(font.id);
    expect(file?.path).toBe(join(dir, 'fonts', `${font?.id}.woff2`));
    expect(ports.fonts.file('0'.repeat(64))).toBeUndefined();
    if (posix && file) {
      expect((await stat(file.path)).mode & 0o777).toBe(0o600);
    }
    expect((await FontLibrary.load(join(dir, 'fonts'))).list()).toEqual([font]);
  });

  it('refuses a file that is not a font, or too large, by reading no more than the limit', async () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 10);
    big.set(sfntFont(nameTable('Big')));
    const { ports, handlers } = await setup({ 'notes.txt': 'hello', 'big.ttf': big });
    ports.pickFile.mockResolvedValueOnce(join(dir, 'notes.txt'));
    expect(await handlers.fonts.import()).toEqual({ ok: false, problem: 'notFont' });
    ports.pickFile.mockResolvedValueOnce(join(dir, 'big.ttf'));
    expect(await handlers.fonts.import()).toEqual({ ok: false, problem: 'tooLarge' });
    expect(await handlers.fonts.import()).toEqual({ ok: false, problem: 'cancelled' });
    expect(ports.changed).not.toHaveBeenCalled();
  });

  it('refuses a family name it cannot show', async () => {
    const { ports, handlers } = await setup({ 'quote.ttf': sfntFont(nameTable('Evil"; x')) });
    ports.pickFile.mockResolvedValue(join(dir, 'quote.ttf'));
    expect(await handlers.fonts.import()).toEqual({ ok: false, problem: 'noFamily' });
  });

  it('refuses more fonts than it keeps, writing nothing', async () => {
    // A full list on disk, rather than MAX_FONTS imports: each import writes two files
    // durably, which is slow enough on Windows to time the test out.
    const full = Array.from({ length: MAX_FONTS }, (_, index) => ({
      id: index.toString(16).padStart(64, '0'),
      family: `Font ${index}`,
      format: 'ttf',
    }));
    await mkdir(join(dir, 'fonts'));
    const { ports, handlers } = await setup({
      'fonts/fonts.json': JSON.stringify(full),
      'more.ttf': sfntFont(nameTable('One more')),
    });
    expect(ports.fonts.list()).toHaveLength(MAX_FONTS);
    ports.pickFile.mockResolvedValue(join(dir, 'more.ttf'));
    expect(await handlers.fonts.import()).toEqual({ ok: false, problem: 'tooMany' });
    expect(await readdir(join(dir, 'fonts'))).toEqual(['fonts.json']);
    expect(ports.changed).not.toHaveBeenCalled();
  });

  it('removes a font and its file', async () => {
    const { ports, handlers } = await setup();
    const added = await ports.fonts.add(sfntFont(nameTable('Gone')));
    const id = added.ok ? added.font.id : '';
    expect(await handlers.fonts.remove(id)).toBe(true);
    expect(await handlers.fonts.remove(id)).toBe(false);
    expect(await handlers.fonts.remove(42)).toBe(false);
    expect(await readdir(join(dir, 'fonts'))).toEqual(['fonts.json']);
    expect(ports.changed).toHaveBeenCalledWith('fonts');
  });

  it('drops entries of a font list it cannot trust', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await mkdir(join(dir, 'fonts'));
    await writeFile(
      join(dir, 'fonts', 'fonts.json'),
      JSON.stringify([{ id: '../x', family: 'X', format: 'ttf' }]),
    );
    expect((await FontLibrary.load(join(dir, 'fonts'))).list()).toEqual([]);
    await writeFile(join(dir, 'fonts', 'fonts.json'), '{');
    expect((await FontLibrary.load(join(dir, 'fonts'))).list()).toEqual([]);
  });
});

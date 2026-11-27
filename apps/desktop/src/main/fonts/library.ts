// The fonts the person added: each file checked (font-file.ts), then kept as
// `fonts/<sha256>.<format>` in the profile with `fonts/fonts.json` listing them, all
// owner-only. The same file added twice is kept once.

import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { type CustomFont, type FontImport, isCustomFont } from '../../shared/fonts';
import { readOptionalFile, writePrivateFile } from '../private-file';
import { Serial } from '../serial';
import { familySchema } from '../themes/schema';
import { checkFont } from './font-file';

/** At most this many fonts are kept. */
export const MAX_FONTS = 40;

const INDEX = 'fonts.json';

export class FontLibrary {
  private readonly serial = new Serial();

  private constructor(
    private readonly directory: string,
    private fonts: readonly CustomFont[],
  ) {}

  /** Reads the list; entries that are not valid are dropped, and an unreadable list is empty. */
  static async load(directory: string): Promise<FontLibrary> {
    let entries: unknown = [];
    try {
      entries = JSON.parse((await readOptionalFile(join(directory, INDEX))) ?? '[]');
    } catch (error) {
      console.warn('Unreadable font list; starting with none', error);
    }
    const fonts = Array.isArray(entries) ? entries.filter(isCustomFont) : [];
    return new FontLibrary(directory, fonts);
  }

  list(): readonly CustomFont[] {
    return this.fonts;
  }

  /** The file of a font in the list, for the app scheme to serve; nothing else. */
  file(id: string): { readonly path: string; readonly font: CustomFont } | undefined {
    const font = this.fonts.find((entry) => entry.id === id);
    return font && { path: join(this.directory, `${font.id}.${font.format}`), font };
  }

  add(bytes: Uint8Array): Promise<FontImport> {
    return this.serial.run(() => this.store(bytes));
  }

  private async store(bytes: Uint8Array): Promise<FontImport> {
    const check = checkFont(bytes);
    if (!check.ok) {
      return check;
    }
    const family = familySchema.safeParse(check.family);
    if (!family.success) {
      return { ok: false, problem: 'noFamily' };
    }
    const id = createHash('sha256').update(bytes).digest('hex');
    const known = this.fonts.find((font) => font.id === id);
    if (known) {
      return { ok: true, font: known };
    }
    if (this.fonts.length >= MAX_FONTS) {
      return { ok: false, problem: 'tooMany' };
    }
    const font: CustomFont = { id, family: family.data, format: check.format };
    await writePrivateFile(join(this.directory, `${id}.${font.format}`), bytes);
    await this.save([...this.fonts, font]);
    return { ok: true, font };
  }

  /** Removes a font and its file; false if there was no such font. */
  remove(id: unknown): Promise<boolean> {
    return this.serial.run(async () => {
      const entry = typeof id === 'string' ? this.file(id) : undefined;
      if (!entry) {
        return false;
      }
      await this.save(this.fonts.filter((font) => font.id !== entry.font.id));
      await rm(entry.path, { force: true });
      return true;
    });
  }

  private async save(fonts: readonly CustomFont[]): Promise<void> {
    await writePrivateFile(join(this.directory, INDEX), `${JSON.stringify(fonts, null, 2)}\n`);
    this.fonts = fonts;
  }
}

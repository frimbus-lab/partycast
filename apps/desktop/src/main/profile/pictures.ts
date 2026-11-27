// Checks and keeps the default profile picture (ADR 0011). A picked file is checked by
// its header only: size, magic bytes and dimensions. The kept picture, cropped by the
// renderer, must be a PNG of exactly PICTURE_SIZE pixels a side; it lives in
// `profile/<sha256>.png` in the profile, owner-only.

import { createHash } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import {
  isDigest,
  MAX_PICTURE_BYTES,
  MAX_SOURCE_BYTES,
  MAX_SOURCE_SIDE,
  PICTURE_SIZE,
  type PictureProblem,
} from '../../shared/profile';
import { readOptionalBytes, writePrivateFile } from '../private-file';
import { PICTURE_TYPES, type PictureHeader, pictureHeader } from './image-header';

export type SourceCheck =
  | { readonly ok: true; readonly header: PictureHeader; readonly type: string }
  | { readonly ok: false; readonly problem: PictureProblem };

/** Whether a picked file is a picture the renderer may decode and crop. */
export function checkSource(bytes: Uint8Array): SourceCheck {
  if (bytes.length > MAX_SOURCE_BYTES) {
    return { ok: false, problem: 'tooLarge' };
  }
  const header = pictureHeader(bytes);
  if (!header) {
    return { ok: false, problem: 'notPicture' };
  }
  if (header.width > MAX_SOURCE_SIDE || header.height > MAX_SOURCE_SIDE) {
    return { ok: false, problem: 'tooLarge' };
  }
  return { ok: true, header, type: PICTURE_TYPES[header.format] };
}

/** Whether `bytes` is a picture to keep: a PNG of exactly PICTURE_SIZE a side. */
export function isKeepable(bytes: Uint8Array): boolean {
  const header = bytes.length <= MAX_PICTURE_BYTES ? pictureHeader(bytes) : undefined;
  return (
    header?.format === 'png' && header.width === PICTURE_SIZE && header.height === PICTURE_SIZE
  );
}

/** The pictures kept in one directory, by digest. */
export class PictureFiles {
  constructor(private readonly directory: string) {}

  /** Keeps `bytes` and returns their digest; throws a TypeError for one not keepable. */
  async keep(bytes: Uint8Array): Promise<string> {
    if (!isKeepable(bytes)) {
      throw new TypeError('A profile picture is a 512-pixel square PNG');
    }
    const digest = createHash('sha256').update(bytes).digest('hex');
    await writePrivateFile(this.path(digest), bytes);
    return digest;
  }

  read(digest: string): Promise<Uint8Array | undefined> {
    return isDigest(digest) ? readOptionalBytes(this.path(digest)) : Promise.resolve(undefined);
  }

  /** Removes every file but the picture `keep` names, if any. */
  async prune(keep: string | null): Promise<void> {
    const names = await readdir(this.directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return [];
      }
      throw error;
    });
    const kept = keep === null ? undefined : `${keep}.png`;
    for (const name of names.filter((entry) => entry !== kept)) {
      await rm(join(this.directory, name), { force: true });
    }
  }

  private path(digest: string): string {
    return join(this.directory, `${digest}.png`);
  }
}

/** Builds the directory's store; exported for the IPC setup. */
export function pictureFiles(profile: string): PictureFiles {
  return new PictureFiles(join(profile, 'profile'));
}

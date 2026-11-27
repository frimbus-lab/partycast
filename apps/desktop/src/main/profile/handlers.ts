// The profile calls the renderer makes over IPC (ADR 0011). The renderer never names a
// file: the main process asks the person in a native dialog and checks the file by its
// header before the sandboxed renderer decodes and crops it. The cropped picture comes
// back as bytes and is kept only if it is a 512-pixel square PNG.

import type { PicturePick } from '../../shared/profile';
import { MAX_SOURCE_BYTES } from '../../shared/profile';
import type { Settings } from '../../shared/settings';
import type { SettingsStore } from '../settings/store';
import { checkSource, type PictureFiles } from './pictures';

export interface ProfilePorts {
  readonly files: PictureFiles;
  readonly settings: Pick<SettingsStore, 'get' | 'changeWith'>;
  /** A picture file the person picks, or `undefined` if they cancel. */
  pickFile(): Promise<string | undefined>;
  /** The file's bytes, or `tooLarge` past `maxBytes`, without reading more. */
  readFile(path: string, maxBytes: number): Promise<Uint8Array | 'tooLarge'>;
}

export interface ProfileHandlers {
  pickPicture(): Promise<PicturePick>;
  /** Keeps a cropped picture as the default; a TypeError for anything else. */
  setPicture(bytes: unknown): Promise<Settings>;
  removePicture(): Promise<Settings>;
  /** The default picture's bytes, or `null` if there is none. */
  picture(): Promise<Uint8Array | null>;
}

export function profileHandlers(ports: ProfilePorts): ProfileHandlers {
  return {
    pickPicture: () => pickPicture(ports),
    setPicture: (bytes) => {
      if (!(bytes instanceof Uint8Array)) {
        return Promise.reject(new TypeError('A picture is bytes'));
      }
      return replacePicture(ports, () => ports.files.keep(bytes));
    },
    removePicture: () => replacePicture(ports, () => Promise.resolve(null)),
    picture: async () => {
      const { picture } = ports.settings.get().profile;
      return picture === null ? null : ((await ports.files.read(picture)) ?? null);
    },
  };
}

async function pickPicture(ports: ProfilePorts): Promise<PicturePick> {
  const path = await ports.pickFile();
  if (!path) {
    return { ok: false, problem: 'cancelled' };
  }
  const bytes = await ports.readFile(path, MAX_SOURCE_BYTES);
  if (bytes === 'tooLarge') {
    return { ok: false, problem: 'tooLarge' };
  }
  const check = checkSource(bytes);
  return check.ok ? { ok: true, bytes, type: check.type } : check;
}

/**
 * Sets the default picture to the one `keep` stores, then removes the files of every
 * other. Both run in the settings queue, so changes in quick succession never remove a
 * picture that a later one set again.
 */
async function replacePicture(
  ports: ProfilePorts,
  keep: () => Promise<string | null>,
): Promise<Settings> {
  const settings = await ports.settings.changeWith(async (current) => ({
    profile: { ...current.profile, picture: await keep() },
  }));
  await tidyPictures(ports).catch((error: unknown) => {
    console.warn('Could not remove the replaced profile picture', error);
  });
  return settings;
}

/**
 * Removes the picture files the settings do not name: a replaced picture, or one a
 * crash left behind. Runs in the settings queue; called at start too.
 */
export async function tidyPictures(ports: Pick<ProfilePorts, 'files' | 'settings'>) {
  await ports.settings.changeWith(async (current) => {
    await ports.files.prune(current.profile.picture);
    return {};
  });
}

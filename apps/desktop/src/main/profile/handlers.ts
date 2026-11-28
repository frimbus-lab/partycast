// The profile calls the renderer makes over IPC (ADR 0011). The renderer never names a
// file: the main process asks the person in a native dialog and checks the file by its
// header before the sandboxed renderer decodes and crops it. The cropped picture comes
// back as bytes and is kept only if it is a 512-pixel square PNG.

import { checkNickname } from '../../shared/nickname';
import type { PicturePick } from '../../shared/profile';
import { MAX_SOURCE_BYTES } from '../../shared/profile';
import {
  isConfirmed,
  type ProfileField,
  type ProfileSettings,
  type Settings,
} from '../../shared/settings';
import { fieldList } from '../settings/schema';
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
  /** Sets the default nickname, normalized; a TypeError for one that breaks the rules. */
  setNickname(nickname: unknown): Promise<Settings>;
  pickPicture(): Promise<PicturePick>;
  /** Keeps a cropped picture as the default; a TypeError for anything else. */
  setPicture(bytes: unknown): Promise<Settings>;
  removePicture(): Promise<Settings>;
  /** Keeps the default fields named as they are, to be used again; a TypeError for others. */
  confirm(fields: unknown): Promise<Settings>;
  /**
   * The default picture's bytes, or `null` if there is none; given a digest, only while
   * that picture is the default, so the caller gets the one it named.
   */
  picture(digest?: unknown): Promise<Uint8Array | null>;
}

export function profileHandlers(ports: ProfilePorts): ProfileHandlers {
  return {
    setNickname: (nickname) => setNickname(ports, nickname),
    pickPicture: () => pickPicture(ports),
    setPicture: (bytes) => {
      if (!(bytes instanceof Uint8Array)) {
        return Promise.reject(new TypeError('A picture is bytes'));
      }
      return replacePicture(ports, () => ports.files.keep(bytes));
    },
    removePicture: () => replacePicture(ports, () => Promise.resolve(null)),
    confirm: (fields) => confirm(ports, fields),
    picture: async (digest) => {
      const { picture } = ports.settings.get().profile;
      if (picture === null || (digest !== undefined && digest !== picture)) {
        return null;
      }
      return (await ports.files.read(picture)) ?? null;
    },
  };
}

/**
 * The person setting their default nickname: empty for none. Setting it confirms the
 * nickname if it was lost (ADR 0016).
 */
function setNickname(ports: ProfilePorts, nickname: unknown): Promise<Settings> {
  if (typeof nickname !== 'string') {
    return Promise.reject(new TypeError('A nickname is text'));
  }
  const check = checkNickname(nickname);
  if (nickname.trim() !== '' && !check.ok) {
    return Promise.reject(new TypeError('A nickname breaks the rules'));
  }
  const normalized = check.ok ? check.nickname : '';
  return ports.settings.changeWith((current) => ({
    profile: confirmed({ ...current.profile, nickname: normalized }, ['nickname']),
  }));
}

/** The person keeping the default fields named, as they are now (ADR 0016). */
function confirm(ports: ProfilePorts, fields: unknown): Promise<Settings> {
  const parsed = fieldList.safeParse(fields);
  if (!parsed.success) {
    return Promise.reject(new TypeError('Not profile fields'));
  }
  return ports.settings.changeWith((current) => ({
    profile: confirmed(current.profile, parsed.data),
  }));
}

/** `profile` with `fields` confirmed: their default may be sent again. */
function confirmed(profile: ProfileSettings, fields: readonly ProfileField[]): ProfileSettings {
  return { ...profile, unconfirmed: profile.unconfirmed.filter((name) => !fields.includes(name)) };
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
    profile: confirmed({ ...current.profile, picture: await keep() }, ['picture']),
  }));
  await tidyPictures(ports).catch((error: unknown) => {
    console.warn('Could not remove the replaced profile picture', error);
  });
  return settings;
}

/**
 * Removes the picture files the settings do not name: a replaced picture, or one a
 * crash left behind. Runs in the settings queue; called at start too. While the default
 * picture was lost and not confirmed since, nothing is removed: the settings that named
 * the file may come back, as after a downgrade or a file that could not be read once.
 */
export async function tidyPictures(ports: Pick<ProfilePorts, 'files' | 'settings'>) {
  await ports.settings.changeWith(async ({ profile }) => {
    if (isConfirmed(profile, 'picture')) {
      await ports.files.prune(profile.picture);
    }
    return {};
  });
}

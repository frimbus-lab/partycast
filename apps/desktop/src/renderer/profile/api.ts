// A member's own profile on one server (docs/spec/profiles.md): uploading a picture,
// changing the nickname or picture, and removing the picture. Server answers are
// shape-checked before use.

import type { Member, UpdateProfile, UploadedAvatar } from '@partycast/protocol';

import { isDigest } from '../../shared/profile';
import type { RestClient, RestResult } from '../connection/rest';
import { isMember } from '../store/snapshot';

/** Pictures the server sends are PNG files of at most this many bytes. */
export const MAX_PICTURE_DOWNLOAD = 4 * 1024 * 1024;
/** A picture download that takes longer is given up. */
export const PICTURE_TIMEOUT_MS = 15_000;

/** A PNG's bytes as a blob, to upload or show. */
export const pngBlob = (png: Uint8Array) => new Blob([new Uint8Array(png)], { type: 'image/png' });

function checked<T>(
  result: RestResult<unknown>,
  valid: (value: unknown) => value is T,
): RestResult<T> {
  if (!result.ok) {
    return result;
  }
  return valid(result.value)
    ? { ok: true, value: result.value }
    : { ok: false, reason: 'unexpected' };
}

const isUploaded = (value: unknown): value is UploadedAvatar =>
  typeof value === 'object' && value !== null && isDigest((value as { avatar?: unknown }).avatar);

/** Uploads a picture; resolves with its digest on the server. */
export async function uploadPicture(rest: RestClient, png: Blob): Promise<RestResult<string>> {
  const result = checked(await rest.upload<unknown>('/avatars', png), isUploaded);
  return result.ok ? { ok: true, value: result.value.avatar } : result;
}

export async function updateMe(
  rest: RestClient,
  change: UpdateProfile,
): Promise<RestResult<Member>> {
  return checked(await rest.request<unknown>('PATCH', '/me', change), isMember);
}

export async function removeMyPicture(rest: RestClient): Promise<RestResult<Member>> {
  return checked(await rest.request<unknown>('DELETE', '/me/avatar'), isMember);
}

/** Uploads `png` and makes it the member's picture on this server. */
export async function setMyPicture(rest: RestClient, png: Blob): Promise<RestResult<Member>> {
  const uploaded = await uploadPicture(rest, png);
  return uploaded.ok ? updateMe(rest, { avatar: uploaded.value }) : uploaded;
}

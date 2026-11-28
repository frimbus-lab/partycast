// The profile part of a fake server for component tests (docs/spec/profiles.md): it
// answers `PATCH /me`, uploads, removals and picture downloads, and lists what was sent.

import type { Member } from '@partycast/protocol';

import type { ProfileField, Settings } from '../../shared/settings';
import { ME, type Override, type Request } from './chat';

/**
 * `settings` as the main process reports them once the default `fields` were lost: each
 * lost field empty, as the defaults that stand in for it are.
 */
export function withLost(settings: Settings, fields: readonly ProfileField[]): Settings {
  const { profile } = settings;
  const lost = (field: ProfileField) => fields.includes(field);
  return {
    ...settings,
    profile: {
      ...profile,
      nickname: lost('nickname') ? '' : profile.nickname,
      picture: lost('picture') ? null : profile.picture,
      unconfirmed: fields,
    },
  };
}

/** The digest every upload is stored under. */
export const DIGEST = 'a'.repeat(64);
/** A PNG signature: enough for the views, which never decode it. */
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Answers the profile endpoints as `me` (by default `ME`). */
export function profileApi(me: Member = ME): Override {
  return ({ method, path, body }) => {
    if (method === 'PATCH' && path === '/me') {
      return { status: 200, body: { ...me, ...(body as object) } };
    }
    if (method === 'POST' && path === '/avatars') {
      return { status: 201, body: { avatar: DIGEST, size: 512 } };
    }
    if (method === 'DELETE' && path === '/me/avatar') {
      return { status: 200, body: me };
    }
    if (method === 'GET' && path === `/avatars/${DIGEST}`) {
      return { status: 200, body: new Blob([PNG], { type: 'image/png' }) };
    }
    return undefined;
  };
}

/** Answers `error` with `status` for requests that `matches`, and the rest as `profileApi`. */
export function refusing(matches: (request: Request) => boolean, status: number, error: string) {
  const api = profileApi();
  return (request: Request) =>
    matches(request) ? { status, body: { error, message: '' } } : api(request);
}

/** The profile changes sent, at `origin` if given: method, path, and body (`png` for bytes). */
export function profileChanges(requests: readonly Request[], origin?: string) {
  return requests
    .filter((request) => request.method !== 'GET')
    .filter((request) => ['/me', '/me/avatar', '/avatars'].includes(request.path))
    .filter((request) => origin === undefined || request.origin === origin)
    .map(({ method, path, body }) => [method, path, body instanceof Blob ? 'png' : body]);
}

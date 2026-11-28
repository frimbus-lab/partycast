// What a server must be sent of the default profile (ADR 0016, profiles.md §4): each
// field that follows the default and was last sent another value, while the default of
// that field is confirmed.

import {
  isConfirmed,
  type ProfileField,
  type ProfileSettings,
  type SentProfile,
  type ServerProfile,
} from '../../shared/settings';

/** What a server must be sent of the default now, field by field, if anything. */
export interface Due {
  readonly nickname?: string;
  /** A new default picture, or `null` to remove the picture. */
  readonly picture?: string | null;
}

/**
 * The fields due: each that follows the default, whose default is confirmed, and that
 * was last sent another value. An empty default nickname is never sent, as a server
 * needs one; nor is a default that was lost and not confirmed since.
 */
export function due(profile: ProfileSettings, entry: ServerProfile): Due {
  const follows = (field: ProfileField) =>
    !entry.custom.includes(field) && isConfirmed(profile, field);
  const nickname =
    follows('nickname') && profile.nickname !== '' && entry.sent.nickname !== profile.nickname;
  const picture = follows('picture') && entry.sent.picture !== profile.picture;
  return {
    ...(nickname ? { nickname: profile.nickname } : {}),
    ...(picture ? { picture: profile.picture } : {}),
  };
}

export const isEmpty = (target: Due) =>
  target.nickname === undefined && target.picture === undefined;

/**
 * `entry` with each field of `target` recorded as sent, unless it was set for the server,
 * reset or sent otherwise since `before`; `undefined` when none is.
 */
export function withSent(
  entry: ServerProfile,
  before: SentProfile,
  target: Due,
): ServerProfile | undefined {
  const fields = (Object.keys(target) as ProfileField[]).filter(
    (field) => !entry.custom.includes(field) && entry.sent[field] === before[field],
  );
  const sent = {
    ...entry.sent,
    ...Object.fromEntries(fields.map((field) => [field, target[field]])),
  };
  return fields.length === 0 ? undefined : { ...entry, sent };
}

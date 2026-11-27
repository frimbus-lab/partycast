// Which profile each server shows (ADR 0011, profiles.md §4), kept in the settings by
// origin. A server follows the default profile only when the person chose so, or when it
// already showed the default nickname the first time it was seen; every other server
// keeps its own profile, and is sent nothing.

import type { Member } from '@partycast/protocol';

import type { ProfileSettings, ServerProfile } from '../../shared/settings';
import type { SettingsClient } from '../settings/settings-client';

export const followsDefault = (profile: ProfileSettings, origin: string) =>
  profile.servers[origin]?.follows === true;

/** Makes `origin` follow the default profile, which it is then sent anew, or keep its own. */
export function setFollows(
  settings: Pick<SettingsClient, 'changeFrom'>,
  origin: string,
  follows: boolean,
): Promise<unknown> {
  const entry: ServerProfile = follows ? { follows: true, sent: null } : { follows: false };
  return settings.changeFrom(({ profile }) => ({
    profile: { ...profile, servers: { ...profile.servers, [origin]: entry } },
  }));
}

/**
 * The decision for a server seen for the first time, signed in as `me`: it follows the
 * default only if it already shows the default nickname, which is then taken as sent.
 */
export function firstSight(profile: ProfileSettings, me: Member): ServerProfile {
  return profile.nickname !== '' && me.nickname === profile.nickname
    ? { follows: true, sent: { nickname: profile.nickname, picture: null } }
    : { follows: false };
}

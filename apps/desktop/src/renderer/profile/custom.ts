// Which profile fields each server has of its own (ADR 0016, profiles.md §4), kept in
// the settings by origin. A field set for a server is the server's to keep; every other
// field follows the default, and changes with it.

import type { Member } from '@partycast/protocol';

import type { DesktopApi } from '../../shared/api';
import type { ServerSession } from '../../shared/servers';
import {
  isConfirmed,
  OWN_FIELDS,
  type ProfileField,
  type ProfileSettings,
  type ServerProfile,
} from '../../shared/settings';
import type { SettingsClient } from '../settings/settings-client';

/**
 * A server without a record yet keeps every field as it is: setting one field must not
 * send the default for the others before the server is seen.
 */
const UNSEEN = OWN_FIELDS;

/** Whether `field` is the server's own; every field is, for a server without a record. */
export const isCustom = (profile: ProfileSettings, origin: string, field: ProfileField) =>
  (profile.servers[origin] ?? UNSEEN).custom.includes(field);

/** The default nickname to use, or none while it was lost and waits to be confirmed. */
export const usableNickname = (profile: ProfileSettings): string =>
  isConfirmed(profile, 'nickname') ? profile.nickname : '';

/**
 * Sets `field` for `origin` alone, or makes it follow the default again, which the
 * server is then sent anew.
 */
export function setCustom(
  settings: Pick<SettingsClient, 'changeFrom'>,
  origin: string,
  field: ProfileField,
  custom: boolean,
): Promise<unknown> {
  return changeEntry(settings, origin, (entry) => {
    const others = entry.custom.filter((name) => name !== field);
    if (custom) {
      return { ...entry, custom: [...others, field] };
    }
    const { [field]: _, ...sent } = entry.sent;
    return { custom: others, sent };
  });
}

/**
 * Lets `field`, set for `origin` just before, follow the default again as it did: the
 * value given was not taken, so what the server was last sent of the default stands.
 */
export function undoCustom(
  settings: Pick<SettingsClient, 'changeFrom'>,
  origin: string,
  field: ProfileField,
): Promise<unknown> {
  return changeEntry(settings, origin, (entry) => ({
    ...entry,
    custom: entry.custom.filter((name) => name !== field),
  }));
}

function changeEntry(
  settings: Pick<SettingsClient, 'changeFrom'>,
  origin: string,
  update: (entry: ServerProfile) => ServerProfile,
): Promise<unknown> {
  return settings.changeFrom(({ profile }) => {
    const next = update(profile.servers[origin] ?? UNSEEN);
    return { profile: { ...profile, servers: { ...profile.servers, [origin]: next } } };
  });
}

/**
 * The record of a server joined before fields had defaults, the first time it is seen
 * signed in as `me`. Nothing the server shows is replaced unless the person chose it:
 * a nickname other than the default was typed when joining, and a picture was set, so
 * either is the server's own. Every other field follows the default.
 */
export function firstSight(profile: ProfileSettings, me: Member): ServerProfile {
  const custom: ProfileField[] = [];
  if (me.nickname !== '' && me.nickname !== profile.nickname) {
    custom.push('nickname');
  }
  if (me.avatar) {
    custom.push('picture');
  }
  return { custom, sent: custom.includes('nickname') ? {} : { nickname: me.nickname } };
}

/**
 * Forgets what was recorded for the servers at `origins`, which were left: their profiles
 * and whether their member list was hidden.
 */
export function forgetServers(
  settings: Pick<SettingsClient, 'changeFrom'>,
  origins: readonly string[],
): Promise<unknown> {
  return settings.changeFrom(({ profile, layout }) => {
    const kept = Object.entries(profile.servers).filter(([origin]) => !origins.includes(origin));
    const membersHidden = layout.membersHidden.filter((origin) => !origins.includes(origin));
    return {
      profile: { ...profile, servers: Object.fromEntries(kept) },
      layout: { ...layout, membersHidden },
    };
  });
}

/** What the person chose for a server when joining it. */
export interface JoinChoices {
  /** They typed the nickname, rather than leaving it to the default. */
  readonly typedNickname: boolean;
  /** Keep the nickname typed as the default, if there is still none. */
  readonly makeDefault: boolean;
  /** The cropped picture they chose for the server, sent once it is joined. */
  readonly picture?: Uint8Array;
}

export interface JoinPorts {
  readonly settings: Pick<SettingsClient, 'get' | 'changeFrom'>;
  readonly profile: Pick<DesktopApi['profile'], 'setNickname'>;
}

/**
 * Records the server just joined, as the settings are when it is recorded. A typed
 * nickname is the server's own unless it is the default; a chosen picture is its own.
 * A typed nickname kept as the default is set, and so confirmed, by the main process.
 */
export async function rememberJoin(
  ports: JoinPorts,
  session: ServerSession,
  choices: JoinChoices,
): Promise<void> {
  const joinedAs = session.member.nickname;
  const { makeDefault, typedNickname } = choices;
  if (typedNickname && makeDefault && usableNickname(ports.settings.get().profile) === '') {
    await ports.profile.setNickname(joinedAs).catch((error: unknown) => {
      console.error('Could not keep the nickname as the default', error);
    });
  }
  await ports.settings.changeFrom(({ profile }) => {
    const custom: ProfileField[] = [];
    if (typedNickname && joinedAs !== usableNickname(profile)) {
      custom.push('nickname');
    }
    if (choices.picture) {
      custom.push('picture');
    }
    const sent = custom.includes('nickname') ? {} : { nickname: joinedAs };
    const servers = { ...profile.servers, [session.server.origin]: { custom, sent } };
    return { profile: { ...profile, servers } };
  });
}

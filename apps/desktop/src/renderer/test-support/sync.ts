// A connected server with a default profile, for the profile sync's tests: the settings,
// a record for the server, and answers held back to race the sync against.

import type { Member } from '@partycast/protocol';

import type { ProfileField, ServerProfile } from '../../shared/settings';
import type { SettingsClient } from '../settings/settings-client';
import type { FakeBridge } from './bridge';
import { connectChat, ME, type Override, type Request, settle } from './chat';
import { profileApi, withLost } from './profile';
import { ORIGIN } from './render';

export const OTHER = 'https://outro.example.com';
/** The digest the fake main process gives the default picture. */
export const DEFAULT_PICTURE = 'd'.repeat(64);

export interface Defaults {
  readonly nickname?: string;
  readonly picture?: boolean;
  readonly answer?: Override;
  readonly me?: Member;
  /** The server's record before the sync starts; none: joined before fields had defaults. */
  readonly record?: ServerProfile;
  /** The default fields that were lost, and wait to be confirmed. */
  readonly unconfirmed?: readonly ProfileField[];
}

/** A connected server and the default profile; the sync runs once `start` is called. */
export async function syncing(defaults: Defaults = {}) {
  const me = defaults.me ?? ME;
  const chat = await connectChat({ me, answer: defaults.answer ?? profileApi(me) });
  const { settings, bridge, profileSync } = chat.services;
  await settings.load();
  await rename(bridge, defaults.nickname ?? '');
  if (defaults.picture) {
    await bridge.profile.setPicture(new Uint8Array([1]));
  }
  if (defaults.record) {
    await record(settings, ORIGIN, defaults.record);
  }
  if (defaults.unconfirmed) {
    bridge.changeSettings(withLost(settings.get(), defaults.unconfirmed));
    await settle();
  }
  const start = async () => {
    profileSync.start();
    await settle();
  };
  return { ...chat, settings, start, servers: () => settings.get().profile.servers };
}

/** The person setting the default nickname, as My Profile does through main. */
export async function rename(bridge: FakeBridge, nickname: string) {
  await bridge.profile.setNickname(nickname);
  await settle();
}

export function record(settings: SettingsClient, origin: string, entry: ServerProfile) {
  return settings.changeFrom(({ profile }) => ({
    profile: { ...profile, servers: { ...profile.servers, [origin]: entry } },
  }));
}

/** An answer held back until `release` is called. */
export function held(answer: Override) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    release,
    answer: (request: Request) => gate.then(() => answer(request) ?? { status: 404 }),
  };
}

/** Holds back the answers to requests that `matches`, and answers the rest at once. */
export function holding(matches: (request: Request) => boolean) {
  const gate = held(profileApi());
  const answer: Override = (request) =>
    matches(request) ? gate.answer(request) : profileApi()(request);
  return { release: gate.release, answer };
}

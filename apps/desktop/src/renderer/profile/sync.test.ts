import type { Member } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type ProfileSettings } from '../../shared/settings';
import type { SettingsClient } from '../settings/settings-client';
import {
  accept,
  connectAnother,
  connectChat,
  ME,
  type Override,
  type Request,
  settle,
} from '../test-support/chat';
import { DIGEST, profileApi, profileChanges, refusing } from '../test-support/profile';
import { ORIGIN } from '../test-support/render';
import { setFollows } from './custom';
import { due } from './sync';

const OTHER = 'https://outro.example.com';
/** The digest the fake main process gives the default picture. */
const DEFAULT_PICTURE = 'd'.repeat(64);

interface Defaults {
  readonly nickname?: string;
  readonly picture?: boolean;
  readonly answer?: Override;
  readonly me?: Member;
}

/** A connected server and the default profile; the sync runs once `start` is called. */
async function syncing(defaults: Defaults = {}) {
  const me = defaults.me ?? ME;
  const chat = await connectChat({ me, answer: defaults.answer ?? profileApi(me) });
  const { settings, bridge, profileSync } = chat.services;
  await settings.load();
  await rename(settings, defaults.nickname ?? '');
  if (defaults.picture) {
    await bridge.profile.setPicture(new Uint8Array([1]));
  }
  const start = async () => {
    profileSync.start();
    await settle();
  };
  return { ...chat, settings, start, servers: () => settings.get().profile.servers };
}

async function rename(settings: SettingsClient, nickname: string) {
  await settings.changeFrom(({ profile }) => ({ profile: { ...profile, nickname } }));
  await settle();
}

/** An answer held back until `release` is called. */
function held(answer: Override) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    release,
    answer: (request: Request) => gate.then(() => answer(request) ?? { status: 404 }),
  };
}

describe('due', () => {
  const profile = (fields: Partial<ProfileSettings>) => ({
    ...DEFAULT_SETTINGS.profile,
    ...fields,
  });

  it('is everything for a server sent nothing yet, but never an empty nickname', () => {
    expect(due(profile({ nickname: 'Ana', picture: DIGEST }), null)).toEqual({
      nickname: 'Ana',
      picture: DIGEST,
    });
    expect(due(profile({ nickname: '' }), null)).toEqual({ picture: null });
  });

  it('is only what changed since it was last sent', () => {
    const sent = { nickname: 'Ana', picture: null };
    expect(due(profile({ nickname: 'Ana' }), sent)).toEqual({});
    expect(due(profile({ nickname: 'Bia', picture: DIGEST }), sent)).toEqual({
      nickname: 'Bia',
      picture: DIGEST,
    });
    expect(due(profile({ nickname: '' }), sent)).toEqual({});
  });
});

describe('deciding a server, once, the first time it is seen, joined before or now', () => {
  it('follows the default only when the server already shows the default nickname', async () => {
    const { api, start, servers } = await syncing({ nickname: 'Ana', picture: true });
    await start();
    expect(profileChanges(api.requests)).toEqual([
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
    expect(servers()).toEqual({
      [ORIGIN]: { follows: true, sent: { nickname: 'Ana', picture: DEFAULT_PICTURE } },
    });
  });

  it.each([
    ['another default nickname', 'Bia'],
    ['no default nickname', ''],
  ])('keeps its own profile with %s, and is sent nothing', async (_, nickname) => {
    const { api, settings, start, servers } = await syncing({ nickname, picture: true });
    await start();
    await rename(settings, 'Caio');
    expect(servers()).toEqual({ [ORIGIN]: { follows: false } });
    expect(profileChanges(api.requests)).toEqual([]);
  });

  it('sends nothing to a server joined under another nickname, however it races', async () => {
    const { api, services, start, servers } = await syncing({ nickname: 'Ana', picture: true });
    await start();
    const bia = build('Member', { id: 7, nickname: 'Bia', role: 'member' });
    await connectAnother(services, OTHER, bia);
    await settle();
    expect(servers()[OTHER]).toEqual({ follows: false });
    expect(profileChanges(api.requests, OTHER)).toEqual([]);
  });
});

describe('ProfileSync', () => {
  it('sends a change of the default once to every following server', async () => {
    const { api, services, settings, start, servers } = await syncing({ nickname: 'Ana' });
    await start();
    await connectAnother(services, OTHER, ME);
    await rename(settings, 'Bia');
    await rename(settings, 'Bia');
    for (const origin of [ORIGIN, OTHER]) {
      expect(profileChanges(api.requests, origin)).toEqual([['PATCH', '/me', { nickname: 'Bia' }]]);
      expect(servers()[origin]).toEqual({
        follows: true,
        sent: { nickname: 'Bia', picture: null },
      });
    }
  });

  it('sends one change at a time, then the latest default', async () => {
    const gate = held(profileApi());
    const answer: Override = (request) =>
      (request.body as { nickname?: string } | undefined)?.nickname === 'Bia'
        ? gate.answer(request)
        : profileApi()(request);
    const { api, settings, start, servers } = await syncing({ nickname: 'Ana', answer });
    await start();
    await rename(settings, 'Bia');
    await rename(settings, 'Cy');
    await rename(settings, 'Caio');
    gate.release();
    await settle();
    expect(profileChanges(api.requests)).toEqual([
      ['PATCH', '/me', { nickname: 'Bia' }],
      ['PATCH', '/me', { nickname: 'Caio' }],
    ]);
    expect(servers()[ORIGIN]).toEqual({ follows: true, sent: { nickname: 'Caio', picture: null } });
  });

  it('stops, and records nothing, when the server stops following mid-change', async () => {
    const gate = held(profileApi());
    const answer: Override = (request) =>
      request.path === '/avatars' ? gate.answer(request) : profileApi()(request);
    const chat = await syncing({ nickname: 'Ana', answer });
    await chat.start();
    await chat.services.bridge.profile.setPicture(new Uint8Array([2]));
    await settle();
    await setFollows(chat.settings, ORIGIN, false);
    gate.release();
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([['POST', '/avatars', 'png']]);
    expect(chat.servers()).toEqual({ [ORIGIN]: { follows: false } });
  });

  it('stops before the next request when the server stops following', async () => {
    const gate = held(profileApi());
    const answer: Override = (request) =>
      request.method === 'PATCH' ? gate.answer(request) : profileApi()(request);
    const chat = await syncing({ nickname: 'Bia', picture: true, answer });
    await chat.start();
    await setFollows(chat.settings, ORIGIN, true);
    await settle();
    await setFollows(chat.settings, ORIGIN, false);
    gate.release();
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([['PATCH', '/me', { nickname: 'Bia' }]]);
    expect(chat.servers()).toEqual({ [ORIGIN]: { follows: false } });
  });

  it('records nothing when the server stops following as the last request ends', async () => {
    const gate = held(profileApi());
    const answer: Override = (request) =>
      request.method === 'PATCH' ? gate.answer(request) : profileApi()(request);
    const chat = await syncing({ nickname: 'Ana', picture: true, answer });
    await chat.start();
    await setFollows(chat.settings, ORIGIN, false);
    gate.release();
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
    expect(chat.servers()).toEqual({ [ORIGIN]: { follows: false } });
  });

  it('says why an upload was refused', async () => {
    const answer = refusing((request) => request.path === '/avatars', 415, 'invalid_image');
    const chat = await syncing({ nickname: 'Ana', picture: true, answer });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await chat.start();
    expect(chat.services.profileSync.failure(ORIGIN)).toEqual({
      ok: false,
      reason: 'invalid_image',
    });
    expect(profileChanges(chat.api.requests)).toEqual([['POST', '/avatars', 'png']]);
  });

  it('sends everything again to a server made to follow the default', async () => {
    const me = build('Member', { id: 1, nickname: 'Ana', role: 'owner', avatar: DIGEST });
    const { api, settings, start } = await syncing({ nickname: 'Bia', me });
    await start();
    expect(profileChanges(api.requests)).toEqual([]);
    await setFollows(settings, ORIGIN, true);
    await settle();
    expect(profileChanges(api.requests)).toEqual([
      ['PATCH', '/me', { nickname: 'Bia' }],
      ['DELETE', '/me/avatar', undefined],
    ]);
  });

  it('does not retry a refused change in a loop, but does after reconnecting', async () => {
    const answer = refusing((request) => request.method === 'PATCH', 500, 'internal');
    const chat = await syncing({ nickname: 'Ana', answer });
    await chat.start();
    await rename(chat.settings, 'Bia');
    await chat.settings.changeFrom(() => ({ locale: 'pt-BR' }));
    await settle();
    expect(profileChanges(chat.api.requests)).toHaveLength(1);
    chat.api.answer(profileApi());
    await act(async () => chat.socket.closeWith(1006));
    await act(async () => chat.services.clock.advance(60_000));
    await accept(chat.services.sockets.last, {});
    await settle();
    expect(profileChanges(chat.api.requests)).toHaveLength(2);
    expect(chat.servers()[ORIGIN]).toEqual({
      follows: true,
      sent: { nickname: 'Bia', picture: null },
    });
  });

  it('says why a change failed, and retries a busy server later', async () => {
    const answer = refusing((request) => request.method === 'PATCH', 503, 'busy');
    const chat = await syncing({ nickname: 'Ana', answer });
    const { profileSync, clock } = chat.services;
    await chat.start();
    await rename(chat.settings, 'Bia');
    expect(profileSync.failure(ORIGIN)).toEqual({ ok: false, reason: 'busy' });
    chat.api.answer(profileApi());
    await act(async () => clock.advance(2_000));
    await settle();
    expect(profileChanges(chat.api.requests)).toHaveLength(2);
    expect(profileSync.failure(ORIGIN)).toBeUndefined();
  });

  it('sends only the nickname to a following server without a picture to remove', async () => {
    const { api, settings, start } = await syncing({ nickname: 'Bia' });
    await start();
    await setFollows(settings, ORIGIN, true);
    await settle();
    expect(profileChanges(api.requests)).toEqual([['PATCH', '/me', { nickname: 'Bia' }]]);
  });

  it('says so when the default picture cannot be read, without retrying', async () => {
    const chat = await syncing({ nickname: 'Ana', picture: true });
    const { profileSync, bridge, clock } = chat.services;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    bridge.profile.picture.mockResolvedValue(null);
    await chat.start();
    expect(profileSync.failure(ORIGIN)).toEqual({ ok: false, reason: 'unexpected' });
    expect(profileChanges(chat.api.requests)).toEqual([]);
    expect(clock.pending()).not.toContain(2_000);
  });

  it('stops waiting to retry once stopped', async () => {
    const answer = refusing((request) => request.method === 'PATCH', 503, 'busy');
    const chat = await syncing({ nickname: 'Ana', answer });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const stop = chat.services.profileSync.start();
    await settle();
    await rename(chat.settings, 'Bia');
    await rename(chat.settings, 'Caio');
    expect(chat.services.clock.pending()).toContain(2_000);
    stop();
    expect(chat.services.clock.pending()).not.toContain(2_000);
  });

  it('forgets the servers that were left', async () => {
    const { services, start, servers } = await syncing({ nickname: 'Ana' });
    await start();
    expect(Object.keys(servers())).toEqual([ORIGIN]);
    await act(async () => services.connections.sync([]));
    await settle();
    expect(servers()).toEqual({});
  });
});

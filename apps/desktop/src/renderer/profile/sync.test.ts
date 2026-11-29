import { build } from '@partycast/testing';
import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type ProfileSettings } from '../../shared/settings';
import { accept, connectAnother, ME, settle } from '../test-support/chat';
import { DIGEST, profileApi, profileChanges, refusing } from '../test-support/profile';
import { ORIGIN } from '../test-support/render';
import { DEFAULT_PICTURE, holding, OTHER, record, rename, syncing } from '../test-support/sync';
import { setCustom } from './custom';
import { due } from './due';

/** A record following the default in every field, sent nothing yet. */
const UNSENT = { custom: [], sent: {} } as const;

describe('due', () => {
  const profile = (fields: Partial<ProfileSettings>) => ({
    ...DEFAULT_SETTINGS.profile,
    ...fields,
  });

  it('is each field that follows the default and was last sent another value', () => {
    const ana = profile({ nickname: 'Ana', picture: DIGEST });
    expect(due(ana, UNSENT)).toEqual({ nickname: 'Ana', picture: DIGEST });
    expect(due(ana, { custom: [], sent: { nickname: 'Ana', picture: DIGEST } })).toEqual({});
    expect(due(ana, { custom: [], sent: { nickname: 'Bia' } })).toEqual({
      nickname: 'Ana',
      picture: DIGEST,
    });
  });

  it('resolves each field on its own, and never sends one set for the server', () => {
    const ana = profile({ nickname: 'Ana', picture: DIGEST });
    expect(due(ana, { custom: ['nickname'], sent: {} })).toEqual({ picture: DIGEST });
    expect(due(ana, { custom: ['picture'], sent: {} })).toEqual({ nickname: 'Ana' });
    expect(due(ana, { custom: ['nickname', 'picture'], sent: {} })).toEqual({});
  });

  it('never sends an empty default nickname, but does send that there is no picture', () => {
    expect(due(profile({ nickname: '' }), UNSENT)).toEqual({ picture: null });
    expect(due(profile({}), { custom: [], sent: { picture: null } })).toEqual({});
  });
});

describe('a server joined before fields had defaults, the first time it is seen', () => {
  it('follows the default in every field when it shows the default nickname', async () => {
    const { api, start, servers } = await syncing({ nickname: 'Ana', picture: true });
    await start();
    expect(profileChanges(api.requests)).toEqual([
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
    expect(servers()).toEqual({
      [ORIGIN]: { custom: [], sent: { nickname: 'Ana', picture: DEFAULT_PICTURE } },
    });
  });

  it.each([
    ['another default nickname', 'Bia'],
    ['no default nickname', ''],
  ])(
    'keeps a nickname typed for it, with %s, and gets the default picture',
    async (_, nickname) => {
      const { api, services, start, servers } = await syncing({ nickname, picture: true });
      await start();
      await rename(services.bridge, 'Caio');
      expect(profileChanges(api.requests)).toEqual([
        ['POST', '/avatars', 'png'],
        ['PATCH', '/me', { avatar: DIGEST }],
      ]);
      expect(servers()).toEqual({
        [ORIGIN]: { custom: ['nickname'], sent: { picture: DEFAULT_PICTURE } },
      });
    },
  );
});

describe('ProfileSync', () => {
  it('sends a change of the default only to the fields that follow it, on every server', async () => {
    const own = { custom: ['nickname'], sent: {} } as const;
    const chat = await syncing({ nickname: 'Ana', record: own });
    await record(chat.settings, OTHER, { custom: [], sent: { nickname: 'Ana', picture: null } });
    await chat.start();
    await connectAnother(chat.services, OTHER, ME);
    await rename(chat.services.bridge, 'Bia');
    await chat.services.bridge.profile.setPicture(new Uint8Array([1]));
    await settle();
    expect(profileChanges(chat.api.requests, ORIGIN)).toEqual([
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
    expect(profileChanges(chat.api.requests, OTHER)).toEqual([
      ['PATCH', '/me', { nickname: 'Bia' }],
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
    expect(chat.servers()[ORIGIN]).toEqual({
      custom: ['nickname'],
      sent: { picture: DEFAULT_PICTURE },
    });
  });

  it('never replaces a field chosen when joining, however the sync races the join', async () => {
    const { api, services, settings, start } = await syncing({ nickname: 'Ana', picture: true });
    await start();
    await record(settings, OTHER, { custom: ['picture'], sent: { nickname: 'Ana' } });
    await connectAnother(services, OTHER, ME);
    await settle();
    expect(profileChanges(api.requests, OTHER)).toEqual([]);
  });

  it('sends one change at a time, then the latest default', async () => {
    const gate = holding((request) => (request.body as { nickname?: string })?.nickname === 'Bia');
    const record = { custom: [], sent: { nickname: 'Ana', picture: null } } as const;
    const chat = await syncing({ nickname: 'Ana', answer: gate.answer, record });
    await chat.start();
    await rename(chat.services.bridge, 'Bia');
    await rename(chat.services.bridge, 'Cy');
    await rename(chat.services.bridge, 'Caio');
    gate.release();
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([
      ['PATCH', '/me', { nickname: 'Bia' }],
      ['PATCH', '/me', { nickname: 'Caio' }],
    ]);
    expect(chat.servers()[ORIGIN]?.sent).toEqual({ nickname: 'Caio', picture: null });
  });

  it('stops, and records nothing, when the field is set for the server mid-change', async () => {
    const gate = holding((request) => request.path === '/avatars');
    const chat = await syncing({ nickname: 'Ana', answer: gate.answer });
    await chat.start();
    await chat.services.bridge.profile.setPicture(new Uint8Array([2]));
    await settle();
    await setCustom(chat.settings, ORIGIN, 'picture', true);
    gate.release();
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([['POST', '/avatars', 'png']]);
    expect(chat.servers()[ORIGIN]).toEqual({
      custom: ['picture'],
      sent: { nickname: 'Ana', picture: null },
    });
  });

  it('checks each field just before its request', async () => {
    const gate = holding((request) => request.method === 'PATCH');
    const record = { custom: [], sent: {} } as const;
    const chat = await syncing({ nickname: 'Bia', picture: true, answer: gate.answer, record });
    await chat.start();
    await setCustom(chat.settings, ORIGIN, 'picture', true);
    gate.release();
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([['PATCH', '/me', { nickname: 'Bia' }]]);
    expect(chat.servers()[ORIGIN]).toEqual({ custom: ['picture'], sent: { nickname: 'Bia' } });
  });

  it('records nothing for a field set for the server as its last request ends', async () => {
    const gate = holding((request) => request.method === 'PATCH');
    const chat = await syncing({ nickname: 'Ana', picture: true, answer: gate.answer });
    await chat.start();
    await setCustom(chat.settings, ORIGIN, 'picture', true);
    gate.release();
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
    expect(chat.servers()[ORIGIN]).toEqual({ custom: ['picture'], sent: { nickname: 'Ana' } });
  });

  it('sends the default again to a field reset to follow it, and only that field', async () => {
    const me = build('Member', { id: 1, nickname: 'Ana', role: 'owner', avatar: DIGEST });
    const record = { custom: ['nickname', 'picture'], sent: {} } as const;
    const { api, settings, start } = await syncing({ nickname: 'Bia', me, record });
    await start();
    expect(profileChanges(api.requests)).toEqual([]);
    await setCustom(settings, ORIGIN, 'nickname', false);
    await settle();
    expect(profileChanges(api.requests)).toEqual([['PATCH', '/me', { nickname: 'Bia' }]]);
    await setCustom(settings, ORIGIN, 'picture', false);
    await settle();
    expect(profileChanges(api.requests).at(-1)).toEqual(['DELETE', '/me/avatar', undefined]);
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

  it('does not retry a refused change in a loop, but does after reconnecting', async () => {
    const answer = refusing((request) => request.method === 'PATCH', 500, 'internal');
    const chat = await syncing({ nickname: 'Ana', answer });
    await chat.start();
    await rename(chat.services.bridge, 'Bia');
    await chat.settings.changeFrom(() => ({ locale: 'pt-BR' }));
    await settle();
    expect(profileChanges(chat.api.requests)).toHaveLength(1);
    chat.api.answer(profileApi());
    await act(async () => chat.socket.closeWith(1006));
    await act(async () => chat.services.clock.advance(60_000));
    await accept(chat.services.sockets.last, {});
    await settle();
    expect(profileChanges(chat.api.requests)).toHaveLength(2);
    expect(chat.servers()[ORIGIN]?.sent).toEqual({ nickname: 'Bia', picture: null });
  });

  it('says why a change failed, and retries a busy server later', async () => {
    const answer = refusing((request) => request.method === 'PATCH', 503, 'busy');
    const chat = await syncing({ nickname: 'Ana', answer });
    const { profileSync, clock } = chat.services;
    await chat.start();
    await rename(chat.services.bridge, 'Bia');
    expect(profileSync.failure(ORIGIN)).toEqual({ ok: false, reason: 'busy' });
    chat.api.answer(profileApi());
    await act(async () => clock.advance(2_000));
    await settle();
    expect(profileChanges(chat.api.requests)).toHaveLength(2);
    expect(profileSync.failure(ORIGIN)).toBeUndefined();
  });

  it('uploads only the default picture due, never another one set meanwhile', async () => {
    const chat = await syncing({ nickname: 'Ana', picture: true, record: UNSENT });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { picture } = chat.services.bridge.profile;
    // As the main process answers once another picture is the default.
    picture.mockResolvedValue(null);
    await chat.start();
    expect(picture).toHaveBeenCalledWith(DEFAULT_PICTURE);
    expect(profileChanges(chat.api.requests)).toEqual([['PATCH', '/me', { nickname: 'Ana' }]]);
    expect(chat.servers()[ORIGIN]?.sent).toEqual({ nickname: 'Ana' });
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
    await rename(chat.services.bridge, 'Bia');
    await rename(chat.services.bridge, 'Caio');
    expect(chat.services.clock.pending()).toContain(2_000);
    stop();
    expect(chat.services.clock.pending()).not.toContain(2_000);
  });

  it('clears a failure once nothing is due', async () => {
    const answer = refusing((request) => request.method === 'PATCH', 500, 'internal');
    const chat = await syncing({ nickname: 'Ana', answer });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await chat.start();
    await rename(chat.services.bridge, 'Bia');
    expect(chat.services.profileSync.failure(ORIGIN)).toBeDefined();
    await setCustom(chat.settings, ORIGIN, 'nickname', true);
    await settle();
    expect(chat.services.profileSync.failure(ORIGIN)).toBeUndefined();
  });

  it('sends a change once, though the settings report it twice, as answer and broadcast', async () => {
    const record = { custom: [], sent: { nickname: 'Ana', picture: null } } as const;
    const chat = await syncing({ nickname: 'Ana', record });
    await chat.start();
    const seen = vi.fn();
    chat.settings.subscribe(seen);
    await rename(chat.services.bridge, 'Bia');
    expect(seen.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(profileChanges(chat.api.requests)).toEqual([['PATCH', '/me', { nickname: 'Bia' }]]);
  });

  it('sends on after a nickname the server refused, and says why', async () => {
    const answer = refusing(
      (request) => (request.body as { nickname?: string } | undefined)?.nickname === 'Bia',
      400,
      'invalid_nickname',
    );
    const record = { custom: [], sent: { nickname: 'Ana', picture: null } } as const;
    const chat = await syncing({ nickname: 'Ana', answer, record });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await chat.start();
    await chat.services.bridge.profile.setPicture(new Uint8Array([1]));
    await rename(chat.services.bridge, 'Bia');
    expect(profileChanges(chat.api.requests).at(-1)).toEqual(['PATCH', '/me', { nickname: 'Bia' }]);
    expect(chat.servers()[ORIGIN]?.sent).toEqual({ nickname: 'Ana', picture: DEFAULT_PICTURE });
    expect(chat.services.profileSync.failure(ORIGIN)?.reason).toBe('invalid_nickname');
  });

  it('tells the person when someone on the server already has the default nickname', async () => {
    const answer = refusing(
      (request) => (request.body as { nickname?: string } | undefined)?.nickname === 'Bia',
      409,
      'nickname_taken',
    );
    const record = { custom: [], sent: { nickname: 'Ana', picture: null } } as const;
    const chat = await syncing({ nickname: 'Ana', answer, record });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await chat.start();
    await rename(chat.services.bridge, 'Bia');
    expect(chat.services.profileSync.failure(ORIGIN)?.reason).toBe('nickname_taken');
    expect(chat.services.profileSync.notice(ORIGIN)).toBe('nicknameTaken');
    expect(chat.servers()[ORIGIN]?.sent.nickname).toBe('Ana');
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

describe('a server seen for the first time', () => {
  it('keeps the picture it shows, though the default has none', async () => {
    const me = build('Member', { id: 1, nickname: 'Ana', role: 'owner', avatar: DIGEST });
    const { api, start, servers } = await syncing({ nickname: 'Ana', me });
    await start();
    expect(profileChanges(api.requests)).toEqual([]);
    expect(servers()[ORIGIN]).toEqual({ custom: ['picture'], sent: { nickname: 'Ana' } });
  });
});

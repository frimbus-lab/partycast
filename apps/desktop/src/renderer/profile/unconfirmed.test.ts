import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { SettingsClient } from '../settings/settings-client';
import { ME, settle } from '../test-support/chat';
import { DIGEST, profileChanges } from '../test-support/profile';
import { ORIGIN } from '../test-support/render';
import { rename, syncing } from '../test-support/sync';
import { ProfileSync } from './sync';

/** A record following the default in every field, sent nothing yet. */
const UNSENT = { custom: [], sent: {} } as const;
const paths = (requests: Parameters<typeof profileChanges>[0]) =>
  profileChanges(requests).map(([method, path]) => `${method} ${path}`);

describe('a default field that was lost', () => {
  it('is sent nowhere until kept or set, while the other field goes on', async () => {
    const chat = await syncing({
      nickname: 'Ana',
      picture: true,
      record: UNSENT,
      unconfirmed: ['picture'],
    });
    await chat.start();
    expect(profileChanges(chat.api.requests)).toEqual([['PATCH', '/me', { nickname: 'Ana' }]]);
    // Saving the nickname confirms the nickname alone.
    await rename(chat.services.bridge, 'Bia');
    expect(paths(chat.api.requests)).toEqual(['PATCH /me', 'PATCH /me']);
    // Choosing a picture confirms the picture.
    await chat.services.bridge.profile.setPicture(new Uint8Array([1]));
    await settle();
    expect(paths(chat.api.requests)).toEqual([
      'PATCH /me',
      'PATCH /me',
      'POST /avatars',
      'PATCH /me',
    ]);
  });

  it('never removes a picture because the default picture was lost', async () => {
    const me = build('Member', { ...ME, avatar: DIGEST });
    const sent = { nickname: 'Ana', picture: DIGEST };
    const record = { custom: [], sent };
    const unconfirmed = ['nickname', 'picture'] as const;
    const chat = await syncing({ nickname: 'Ana', me, record, unconfirmed });
    await chat.start();
    await rename(chat.services.bridge, 'Bia');
    expect(paths(chat.api.requests)).toEqual(['PATCH /me']);
    expect(chat.servers()[ORIGIN]?.sent).toEqual({ nickname: 'Bia', picture: DIGEST });
    // Keeping no picture as the default is the person's choice: it reaches the server.
    await chat.services.bridge.profile.confirm(['picture']);
    await settle();
    expect(paths(chat.api.requests)).toEqual(['PATCH /me', 'DELETE /me/avatar']);
  });

  it('is not sent to a server joined or first seen meanwhile', async () => {
    const chat = await syncing({ nickname: 'Ana', picture: true, unconfirmed: ['picture'] });
    await chat.start();
    // Seen for the first time, the server is recorded; its picture waits for the default.
    expect(chat.servers()[ORIGIN]).toEqual({ custom: [], sent: { nickname: 'Ana' } });
    await rename(chat.services.bridge, 'Bia');
    expect(paths(chat.api.requests)).toEqual(['PATCH /me']);
    await chat.services.bridge.profile.setPicture(new Uint8Array([1]));
    await settle();
    expect(paths(chat.api.requests)).toEqual(['PATCH /me', 'POST /avatars', 'PATCH /me']);
  });

  it('lets a picture chosen when joining through', async () => {
    const joined = { custom: ['picture'], sent: {} } as const;
    const chat = await syncing({
      nickname: 'Ana',
      unconfirmed: ['nickname', 'picture'],
      record: joined,
    });
    await chat.start();
    await chat.services.profileSync.sendJoinPicture(ORIGIN, new Uint8Array([7]));
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
  });
});

describe('settings that did not load', () => {
  it('record and send nothing', async () => {
    const chat = await syncing({ nickname: 'Ana', picture: true });
    const { bridge, clock, connections, pendingWork } = chat.services;
    // The defaults a client shows before its settings load name no server.
    const sync = new ProfileSync({
      connections,
      settings: new SettingsClient(bridge.settings),
      clock,
      pendingWork,
      picture: (digest) => bridge.profile.picture(digest),
    });
    sync.start();
    await settle();
    expect([profileChanges(chat.api.requests), chat.servers()]).toEqual([[], {}]);
  });
});

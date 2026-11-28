import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { answerPing, type Request, settle } from '../test-support/chat';
import { DIGEST, profileApi, profileChanges, refusing } from '../test-support/profile';
import { ORIGIN } from '../test-support/render';
import { held, holding, syncing } from '../test-support/sync';
import { setCustom } from './custom';

describe('the picture chosen when joining', () => {
  const joined = { custom: ['picture'], sent: { nickname: 'Ana' } } as const;
  const own = new Uint8Array([7]);

  it('is sent once the server is joined, and stays the server’s own', async () => {
    const chat = await syncing({ nickname: 'Ana', picture: true, record: joined });
    await chat.start();
    await chat.services.profileSync.sendJoinPicture(ORIGIN, own);
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
    expect(chat.servers()[ORIGIN]?.custom).toEqual(['picture']);
    expect(chat.services.profileSync.notice(ORIGIN)).toBeUndefined();
  });

  it('is sent again after a busy server asks to wait', async () => {
    const answer = refusing((request) => request.path === '/avatars', 503, 'busy');
    const chat = await syncing({ nickname: 'Ana', record: joined, answer });
    await chat.start();
    await chat.services.profileSync.sendJoinPicture(ORIGIN, own);
    await settle();
    chat.api.answer(profileApi());
    await act(async () => chat.services.clock.advance(2_000));
    await settle();
    expect(profileChanges(chat.api.requests).map(([, path]) => path)).toEqual([
      '/avatars',
      '/avatars',
      '/me',
    ]);
    expect(chat.services.profileSync.notice(ORIGIN)).toBeUndefined();
  });

  it('lets the default stand in when the server refuses it, and says so', async () => {
    const answer = refusing((request) => request.path === '/avatars', 415, 'invalid_image');
    const chat = await syncing({ nickname: 'Ana', record: joined, answer });
    const { profileSync } = chat.services;
    await chat.start();
    await profileSync.sendJoinPicture(ORIGIN, own);
    await settle();
    expect(chat.servers()[ORIGIN]?.custom).toEqual([]);
    expect(profileSync.notice(ORIGIN)).toBe('pictureRefused');
    profileSync.dismiss(ORIGIN);
    expect(profileSync.notice(ORIGIN)).toBeUndefined();
  });

  it('says so when it could not be sent after a few tries, and stays the server’s own', async () => {
    const answer = refusing((request) => request.path === '/avatars', 500, 'internal');
    const chat = await syncing({ nickname: 'Ana', record: joined, answer });
    await chat.start();
    await chat.services.profileSync.sendJoinPicture(ORIGIN, own);
    // A second at a time, answering the server's pings, past every wait.
    for (let second = 0; second < 40; second += 1) {
      await act(async () => {
        chat.services.clock.advance(1_000);
        answerPing(chat.socket);
      });
      await settle();
    }
    await settle();
    expect(profileChanges(chat.api.requests)).toHaveLength(5);
    expect(chat.services.profileSync.notice(ORIGIN)).toBe('pictureNotSent');
    expect(chat.servers()[ORIGIN]?.custom).toEqual(['picture']);
  });

  it('waits no longer once the profile dialog gives the server another picture', async () => {
    const answer = refusing((request) => request.path === '/avatars', 503, 'busy');
    const chat = await syncing({ nickname: 'Ana', record: joined, answer });
    const { profileSync, pendingWork, clock } = chat.services;
    await chat.start();
    await profileSync.sendJoinPicture(ORIGIN, own);
    await settle();
    expect(pendingWork.held()).toBe(true);
    profileSync.dropJoinPicture(ORIGIN);
    expect(pendingWork.held()).toBe(false);
    chat.api.answer(profileApi());
    await act(async () => clock.advance(2_000));
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([['POST', '/avatars', 'png']]);
  });

  it('leaves a picture the dialog chose alone when the server refuses the one replaced', async () => {
    const refused = refusing((request) => request.path === '/avatars', 415, 'invalid_image');
    const gate = held(refused);
    const answer = (request: Request) =>
      request.path === '/avatars' ? gate.answer(request) : refused(request);
    const chat = await syncing({ nickname: 'Ana', record: joined, answer });
    const { profileSync } = chat.services;
    await chat.start();
    await profileSync.sendJoinPicture(ORIGIN, own);
    profileSync.dropJoinPicture(ORIGIN);
    gate.release();
    await settle();
    expect(chat.servers()[ORIGIN]?.custom).toEqual(['picture']);
    expect(profileSync.notice(ORIGIN)).toBeUndefined();
  });

  it('holds a restart to update while it waits to be sent', async () => {
    const gate = holding((request) => request.path === '/avatars');
    const chat = await syncing({ nickname: 'Ana', record: joined, answer: gate.answer });
    const { profileSync, pendingWork } = chat.services;
    await chat.start();
    await profileSync.sendJoinPicture(ORIGIN, own);
    expect(pendingWork.held()).toBe(true);
    gate.release();
    await settle();
    expect(profileChanges(chat.api.requests)).toHaveLength(2);
    expect(pendingWork.held()).toBe(false);
  });

  it('is not shown once the picture follows the default again', async () => {
    const gate = holding((request) => request.path === '/avatars');
    const chat = await syncing({ nickname: 'Ana', record: joined, answer: gate.answer });
    await chat.start();
    await chat.services.profileSync.sendJoinPicture(ORIGIN, own);
    await setCustom(chat.settings, ORIGIN, 'picture', false);
    gate.release();
    await settle();
    expect(profileChanges(chat.api.requests)).toEqual([['POST', '/avatars', 'png']]);
    expect(chat.services.profileSync.notice(ORIGIN)).toBeUndefined();
  });
});

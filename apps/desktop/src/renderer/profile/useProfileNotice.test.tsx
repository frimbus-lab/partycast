import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ProfileField } from '../../shared/settings';
import { settle } from '../test-support/chat';
import { refusing, withLost } from '../test-support/profile';
import { ORIGIN } from '../test-support/render';
import { syncing } from '../test-support/sync';

/** The sidebar's notice once Os Amigos refused the picture chosen when joining it. */
async function refusedNotice(picture: boolean, lost: readonly ProfileField[] = []) {
  const answer = refusing((request) => request.path === '/avatars', 415, 'invalid_image');
  const record = { custom: ['picture'], sent: { nickname: 'Ana' } } as const;
  const chat = await syncing({ nickname: 'Ana', picture, record, answer });
  if (lost.length > 0) {
    chat.services.bridge.changeSettings(withLost(chat.settings.get(), lost));
    await settle();
  }
  await chat.start();
  await chat.services.profileSync.sendJoinPicture(ORIGIN, new Uint8Array([7]));
  await settle();
  return (await screen.findByRole('alert')).textContent;
}

describe('the notice about a picture chosen when joining', () => {
  it('names what stands in for a picture the server refused', async () => {
    expect(await refusedNotice(true)).toMatch(/so it shows your default picture\./);
  });

  it('says the initials stand in when there is no default picture', async () => {
    expect(await refusedNotice(false)).toMatch(/You have no default picture, so it shows your/);
  });

  it('says the default picture comes once kept, while it is paused', async () => {
    expect(await refusedNotice(true, ['picture'])).toMatch(/once you keep one in My Profile/);
  });
});

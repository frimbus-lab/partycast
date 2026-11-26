import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { MAX_BODY_LENGTH } from '../../shared/notifications';
import { createTranslator } from '../i18n/translate';
import { initialState } from '../store/server-state';
import { cut, notificationRequest } from './request';

describe('what a notification says', () => {
  const state = {
    ...initialState,
    members: new Map([[2, build('Member', { id: 2, nickname: 'Bruno' })]]),
    channels: [build('Channel', { id: 1, name: 'general', kind: 'text' })],
  };
  const source = {
    origin: 'https://amigos.example',
    state,
    t: createTranslator('en').t,
  };

  it('names the server, channel and author, and hides spoilers', () => {
    const message = {
      ...build('Message', { id: 5, channelId: 1, authorId: 2, mentions: [2] }),
      content: '**hey** <@2> ||the ending||',
    };
    expect(notificationRequest(source, message, true)).toEqual({
      origin: 'https://amigos.example',
      channelId: 1,
      messageId: 5,
      channel: 'general',
      author: 'Bruno',
      body: 'hey @Bruno ▒▒▒▒▒',
      mention: true,
    });
    const elsewhere = { ...message, channelId: 9, authorId: 7 };
    expect(notificationRequest(source, elsewhere, false)).toMatchObject({
      channel: '',
      author: 'former member',
    });
  });

  it('cuts long text with an ellipsis, never through a character', () => {
    expect(cut('short', 10)).toBe('short');
    expect(cut('abcdefghij', 5)).toBe('abcd…');
    expect(cut(`abc${'🎮'.repeat(5)}`, 5)).toBe('abc…');
    const long = notificationRequest(
      source,
      { ...build('Message', { channelId: 1 }), content: 'x'.repeat(5000), mentions: [] },
      false,
    );
    expect(long.body).toHaveLength(MAX_BODY_LENGTH);
  });
});

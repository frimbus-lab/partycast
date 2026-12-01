import type { Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { createTranslator } from '../i18n/translate';
import { initialState, type ServerState } from '../store/server-state';
import { type Arrival, announcement, arrivalOf, MAX_SPOKEN_LENGTH } from './announce';

const t = createTranslator('en').t;
const pt = createTranslator('pt-BR').t;

function stateWith(): ServerState {
  const members = [
    build('Member', { id: 1, nickname: 'Ana' }),
    build('Member', { id: 2, nickname: 'Bruno' }),
  ];
  return {
    ...initialState,
    me: members[0],
    members: new Map(members.map((member) => [member.id, member])),
  };
}

let nextId = 1;
const arrival = (author: string, text: string, mentionsMe = false): Arrival => ({
  id: nextId++,
  author,
  text,
  mentionsMe,
});

describe('announcing arrivals', () => {
  it('reads a message as one plain line, mentions as names, spoilers kept hidden', () => {
    const message = build('Message', {
      authorId: 2,
      content: '**hi** <@1>, ||the ending||\n> see `this`',
      mentions: [1],
      attachments: undefined,
    });
    expect(arrivalOf(t, stateWith(), message)).toEqual({
      id: message.id,
      author: 'Bruno',
      text: 'hi @Ana, spoiler see this',
      mentionsMe: true,
    });
    const long = build('Message', {
      authorId: 2,
      content: 'a'.repeat(500),
      mentions: [],
      attachments: undefined,
    });
    const { text, mentionsMe } = arrivalOf(t, stateWith(), long);
    expect(text).toHaveLength(MAX_SPOKEN_LENGTH);
    expect(text.endsWith('…')).toBe(true);
    expect(mentionsMe).toBe(false);
  });

  it('reads out a small batch, saying who mentioned the reader', () => {
    const batch = [arrival('Bruno', 'hi'), arrival('Carla', 'look', true)];
    expect(announcement(t, 'en', batch)).toEqual(['Bruno: hi', 'Carla mentioned you: look']);
    expect(announcement(pt, 'pt-BR', batch)).toEqual(['Bruno: hi', 'Carla mencionou você: look']);
  });

  it('sums up a larger batch by count and authors, and who mentioned the reader', () => {
    const batch = [
      arrival('Bruno', 'one'),
      arrival('Carla', 'two', true),
      arrival('Bruno', 'three'),
      arrival('Bruno', 'four', true),
    ];
    expect(announcement(t, 'en', batch)).toEqual([
      '4 new messages from Bruno and Carla',
      'Carla and Bruno mentioned you.',
    ]);
    expect(announcement(pt, 'pt-BR', batch.slice(0, 1).concat(batch.slice(0, 3)))).toEqual([
      '4 mensagens novas de Bruno e Carla',
      'Carla mencionou você.',
    ]);
    const crowd = ['A', 'B', 'C', 'D'].map((name) => arrival(name, 'hey'));
    expect(announcement(t, 'en', crowd)).toEqual(['4 new messages']);
  });
});

describe('announcing files', () => {
  it('says how many files a message carries, after its text', () => {
    const file = build('Attachment');
    const files = build('Message', { authorId: 2, content: 'look', mentions: [] });
    const message = { ...files, attachments: [file, file] } as Message;
    expect(arrivalOf(t, stateWith(), message).text).toBe('look 2 files');
    const bare = { ...message, content: '', attachments: [file] } as Message;
    expect(arrivalOf(t, stateWith(), bare).text).toBe('1 file');
  });
});

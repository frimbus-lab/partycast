import { fc, test } from '@fast-check/vitest';
import type { Message } from '@partycast/protocol';
import { arbitrary, build, buildList, wire } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { isAttachment, isMessage, MAX_SHOWN_ATTACHMENTS, normalizeMessage, pagePath } from './api';

describe('isMessage', () => {
  /** Times that fit in a date. */
  const time = (value: number) => value % 8_640_000_000_000;
  const dated = arbitrary('Message').map((message) => ({
    ...message,
    createdAt: time(message.createdAt),
    ...(message.editedAt === undefined ? {} : { editedAt: time(message.editedAt) }),
  }));

  test.prop([dated])('accepts every message the protocol allows', (message) => {
    expect(isMessage(message)).toBe(true);
  });

  test.prop([wire.arbitrary('Message')])(
    'accepts what a newer server may send, with null for absent fields',
    (message) => {
      fc.pre(Number.isSafeInteger(message.id));
      const normalized = normalizeMessage(message as never);
      expect(Object.values(normalized)).not.toContain(null);
    },
  );

  it.each([
    ['a missing id', { id: undefined }],
    ['an id of 0', { id: 0 }],
    ['content that is not text', { content: 5 }],
    ['mentions that are not ids', { mentions: ['1'] }],
    ['reactions without emoji', { reactions: [{ memberIds: [1] }] }],
    ['a reaction with a bad member', { reactions: [{ emoji: 'x', memberIds: [-1] }] }],
    ['a time that is not a number', { createdAt: 'now' }],
    ['an edit time that is not a number', { editedAt: 'later' }],
    ['a silent flag that is not boolean', { silent: 'yes' }],
    ['a time no date can hold', { createdAt: 9e12 }],
    ['an edit time no date can hold', { editedAt: -9e12 }],
  ])('refuses %s', (_, change) => {
    expect(isMessage({ ...build('Message'), ...change })).toBe(false);
  });

  it('refuses things that are not objects', () => {
    expect([null, 'message', 3].some(isMessage)).toBe(false);
  });
});

describe('normalizeMessage', () => {
  it('cuts content longer than any message can be to the limit, by characters', () => {
    const long = { ...build('Message'), content: '🎮'.repeat(4100) };
    expect([...normalizeMessage(long).content]).toHaveLength(4000);
    const fine = { ...build('Message'), content: 'é'.repeat(4000) };
    expect(normalizeMessage(fine).content).toBe(fine.content);
  });
});

describe('pagePath', () => {
  it('asks for one page of history, by position', () => {
    expect(pagePath(4, { kind: 'latest' })).toBe('/channels/4/messages?limit=50');
    expect(pagePath(4, { kind: 'before', id: 9 })).toBe('/channels/4/messages?limit=50&before=9');
    expect(pagePath(4, { kind: 'around', id: 9 })).toBe('/channels/4/messages?limit=50&around=9');
  });
});

describe('attachments in messages (ADR 0025)', () => {
  it('keeps well-formed files with sanitized names, and drops the rest', () => {
    const file = build('Attachment', { name: '../../secret‮txt.exe' });
    const message = {
      ...build('Message', { createdAt: 1000, editedAt: undefined }),
      attachments: [file, { id: 'x' }, { ...file, width: null }],
    } as unknown as Message;
    expect(isMessage(message)).toBe(true);
    const { attachments } = normalizeMessage(message);
    expect(attachments?.map((a) => a.name)).toEqual(['secrettxt.exe', 'secrettxt.exe']);
    expect(attachments?.[1]).not.toHaveProperty('width');
    const none = normalizeMessage({ ...build('Message'), attachments: [] });
    expect(none).not.toHaveProperty('attachments');
  });

  it('shows at most twenty files of one message', () => {
    const many = buildList('Attachment', 25);
    const message = { ...build('Message'), attachments: many };
    expect(normalizeMessage(message).attachments).toHaveLength(MAX_SHOWN_ATTACHMENTS);
    expect(isAttachment({ ...many[0], size: -1 })).toBe(false);
  });
});

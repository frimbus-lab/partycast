import { fc, test } from '@fast-check/vitest';
import type { Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { messageSequence } from '../test-support/messages';
import { buildRows, calendarDay, firstUnread, GROUP_WINDOW_SECONDS, type Row } from './rows';

const dayOf = calendarDay('UTC');
const options = { unreadAfter: undefined, me: 1, hasOlder: false, dayOf };
const messageRows = (rows: readonly Row[]) =>
  rows.filter((row): row is Extract<Row, { kind: 'message' }> => row.kind === 'message');

describe('buildRows', () => {
  test.prop([messageSequence()])('shows every message once, in order', (messages) => {
    const rows = buildRows(messages, [], options);
    expect(messageRows(rows).map((row) => row.message)).toEqual(messages);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  test.prop([messageSequence()])(
    'puts a day divider before the first message and each one on a new day',
    (messages) => {
      const rows = buildRows(messages, [], options);
      messages.forEach((message, index) => {
        const at = rows.findIndex((row) => row.kind === 'message' && row.message === message);
        const previous = messages[index - 1];
        const newDay = !previous || dayOf(previous.createdAt) !== dayOf(message.createdAt);
        const before = rows.slice(0, at).findLast((row) => row.kind !== 'unread');
        expect(before?.kind === 'day').toBe(newDay);
      });
    },
  );

  test.prop([messageSequence()])(
    'starts a group on an author change, a gap of over 7 minutes, a reply or a divider',
    (messages) => {
      const rows = buildRows(messages, [], options);
      let previous: Message | undefined;
      rows.forEach((row, index) => {
        if (row.kind !== 'message') {
          return;
        }
        const { message } = row;
        const divided = rows[index - 1]?.kind !== 'message';
        const sameAuthor =
          message.authorId !== undefined && message.authorId === previous?.authorId;
        const gap = message.createdAt - (previous?.createdAt ?? 0);
        const joins =
          !divided &&
          sameAuthor &&
          gap >= 0 &&
          gap <= GROUP_WINDOW_SECONDS &&
          message.replyTo === undefined;
        expect(row.head).toBe(!joins);
        previous = message;
      });
    },
  );

  test.prop([messageSequence(), fc.integer({ min: 0, max: 60 }), fc.boolean()])(
    'puts at most one unread divider, before the first new message by someone else',
    (messages, unreadAfter, hasOlder) => {
      const rows = buildRows(messages, [], { ...options, unreadAfter, hasOlder });
      const dividers = rows.flatMap((row, index) => (row.kind === 'unread' ? [index] : []));
      expect(dividers.length).toBeLessThanOrEqual(1);
      const first = messages.findIndex((m) => m.id > unreadAfter && m.authorId !== 1);
      const known = first > 0 || (first === 0 && !hasOlder);
      expect(dividers.length).toBe(known ? 1 : 0);
      if (known) {
        const next = rows[(dividers[0] ?? 0) + 1];
        expect(next?.kind === 'message' && next.message).toBe(messages[first]);
        expect(next?.kind === 'message' && next.head).toBe(true);
      }
    },
  );

  it('places the divider at the start of a page loaded right after the read position', () => {
    const messages = [build('Message', { id: 8, authorId: 2 })];
    const unread = { unreadAfter: 7, me: 1, hasOlder: true };
    expect(firstUnread(messages, unread)).toBeUndefined();
    expect(firstUnread(messages, { ...unread, startsAfter: 7 })).toBe(0);
    expect(firstUnread(messages, { ...unread, unreadAfter: undefined })).toBeUndefined();
  });

  test.prop([messageSequence(), fc.array(fc.boolean(), { maxLength: 30 })])(
    'puts each deleted message in its place, once, and starts a group after it',
    (messages, deletions) => {
      const deleted = messages.filter((_, index) => deletions[index]);
      const kept = messages.filter((_, index) => !deletions[index]);
      const places = deleted.map(({ id, createdAt }) => ({ id, createdAt }));
      const rows = buildRows(kept, [], { ...options, deleted: places, loaded: true });
      const shown = rows.flatMap((row) => {
        if (row.kind === 'message') {
          return [row.key];
        }
        return row.kind === 'deleted' ? [row.key] : [];
      });
      const keyOf = (message: Message, index: number) =>
        `${deletions[index] ? 'deleted' : 'message'}-${message.id}`;
      expect(shown).toEqual(messages.map(keyOf));
      rows.forEach((row, index) => {
        const next = rows[index + 1];
        if (row.kind === 'deleted' && next?.kind === 'message') {
          expect(next.head).toBe(true);
        }
      });
    },
  );

  it('shows deleted messages only within the loaded stretch, and never over a loaded one', () => {
    const loaded = [3, 6].map((id) => build('Message', { id, authorId: 2, createdAt: 1000 }));
    const deleted = [1, 4, 6, 8].map((id) => ({ id, createdAt: 1000 }));
    const keys = (more: { hasOlder: boolean; hasNewer: boolean; loaded?: boolean }) =>
      buildRows(loaded, [], { ...options, loaded: true, ...more, deleted })
        .filter((row) => row.kind !== 'day')
        .map((row) => row.key);
    expect(keys({ hasOlder: false, hasNewer: false })).toEqual([
      'deleted-1',
      'message-3',
      'deleted-4',
      'message-6',
      'deleted-8',
    ]);
    expect(keys({ hasOlder: true, hasNewer: true })).toEqual([
      'message-3',
      'deleted-4',
      'message-6',
    ]);
    // Before the history has loaded, nothing places them.
    expect(keys({ hasOlder: false, hasNewer: false, loaded: false })).toEqual([
      'message-3',
      'message-6',
    ]);
  });

  it('groups pending messages with the member’s own recent ones', () => {
    const mine = build('Message', { id: 3, authorId: 1, createdAt: 1000 });
    const pending = {
      localId: 'pending-1',
      content: 'hi',
      createdAt: 1060,
      state: 'sending',
      attempts: 1,
    } as const;
    const later = { ...pending, localId: 'pending-2', createdAt: 2000 };
    const rows = buildRows([mine], [pending, later], options);
    expect(rows.map((row) => [row.kind, 'head' in row ? row.head : null])).toEqual([
      ['day', null],
      ['message', true],
      ['pending', false],
      ['pending', true],
    ]);
  });
});

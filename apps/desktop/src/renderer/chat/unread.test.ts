import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { fromLatest } from './timeline';
import { showsUnreadPill, unreadSummary } from './unread';

const message = (id: number, authorId: number) =>
  build('Message', { id, authorId, createdAt: 1000 + id });

describe('unreadSummary', () => {
  const timeline = fromLatest([message(5, 2), message(6, 1), message(7, 3), message(8, 2)]);

  it('counts new messages by others since the read position', () => {
    expect(unreadSummary(timeline, 5, 1)).toEqual({ count: 2, more: false, since: 1007 });
    expect(unreadSummary(timeline, 8, 1)).toBeUndefined();
    expect(unreadSummary(timeline, undefined, 1)).toBeUndefined();
  });

  it('says when the first new message is older than any loaded', () => {
    const partial = { ...timeline, hasOlder: true };
    expect(unreadSummary(partial, 2, 1)).toEqual({ count: 3, more: true, since: 1005 });
    expect(unreadSummary(partial, 5, 1)?.more).toBe(false);
  });
});

describe('showsUnreadPill', () => {
  const summary = { count: 3, more: false, since: 0 };
  const shown = { summary, stillUnread: true, dividerAbove: true, dividerLoaded: true };

  it('shows while the divider is out of view, until the channel is read', () => {
    expect(showsUnreadPill(shown)).toBe(true);
    expect(showsUnreadPill({ ...shown, dividerAbove: false, dividerLoaded: false })).toBe(true);
    expect(showsUnreadPill({ ...shown, dividerAbove: false })).toBe(false);
    expect(showsUnreadPill({ ...shown, stillUnread: false })).toBe(false);
    expect(showsUnreadPill({ ...shown, summary: undefined })).toBe(false);
  });
});

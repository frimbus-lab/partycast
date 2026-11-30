import { fc, test } from '@fast-check/vitest';
import type { Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { messageSequence } from '../test-support/messages';
import { PAGE_SIZE } from './api';
import {
  emptyTimeline,
  findMessage,
  fromAfter,
  fromAround,
  fromLatest,
  MAX_RETAINED,
  type Timeline,
  withArrival,
  withNewer,
  withOlder,
  withoutMessage,
  withoutReactionsOf,
  withUpdate,
} from './timeline';

const ids = (timeline: Timeline) => timeline.messages.map((message) => message.id);
const pages = (count: number, first: number) =>
  Array.from({ length: count }, (_, n) => message(first + n));
const message = (id: number) => build('Message', { id, channelId: 1 });

function expectWellFormed(timeline: Timeline): void {
  const list = ids(timeline);
  expect(list).toEqual([...new Set(list)].sort((a, b) => a - b));
  expect(list.length).toBeLessThanOrEqual(MAX_RETAINED);
}

describe('a removed member’s reactions (chat.md §9)', () => {
  it('go from every message, and a reaction left without anyone goes too', () => {
    const reacted = (id: number, reactions: Message['reactions']) =>
      build('Message', { id, reactions });
    const timeline = fromLatest([
      reacted(1, [
        { emoji: '👍', memberIds: [3] },
        { emoji: '🎉', memberIds: [2, 3] },
      ]),
      reacted(2, [{ emoji: '👍', memberIds: [2] }]),
    ]);
    const kept = timeline.messages[1];
    const after = withoutReactionsOf(timeline, 3);
    expect(after.messages[0]?.reactions).toEqual([{ emoji: '🎉', memberIds: [2] }]);
    expect(after.messages[1]).toBe(kept);
  });
});

describe('timeline', () => {
  test.prop([
    messageSequence({ maxLength: 60, firstId: 500 }),
    fc.array(
      fc.oneof(
        fc.record({ kind: fc.constant('older'), size: fc.integer({ min: 0, max: PAGE_SIZE }) }),
        fc.record({ kind: fc.constant('newer'), size: fc.integer({ min: 0, max: PAGE_SIZE }) }),
        fc.record({ kind: fc.constant('arrival'), following: fc.boolean() }),
      ),
      { maxLength: 12 },
    ),
  ])('stays ascending, unique and within the cap, whatever arrives', (start, steps) => {
    let timeline = fromLatest(start);
    let next = 10_000;
    for (const step of steps) {
      const oldest = timeline.messages[0]?.id ?? 500;
      if (step.kind === 'older') {
        timeline = withOlder(timeline, pages(step.size, Math.max(1, oldest - step.size)));
      } else if (step.kind === 'newer') {
        timeline = withNewer(timeline, pages(step.size, next));
        next += step.size;
      } else {
        timeline = withArrival(timeline, message(next), step.following);
        next += 1;
      }
      expectWellFormed(timeline);
    }
  });

  it('knows whether more history exists from the size of the newest page', () => {
    expect(fromLatest(pages(PAGE_SIZE, 1))).toMatchObject({ hasOlder: true, hasNewer: false });
    expect(fromLatest(pages(3, 1))).toMatchObject({ hasOlder: false, hasNewer: false });
    expect(emptyTimeline).toMatchObject({ messages: [], hasOlder: false });
  });

  it('lets the newest messages go when older pages pass the cap, and leaves the live end', () => {
    let timeline = fromLatest(pages(PAGE_SIZE, 1000));
    for (let page = 1; page <= 4; page += 1) {
      timeline = withOlder(timeline, pages(PAGE_SIZE, 1000 - page * PAGE_SIZE));
    }
    expect(timeline.messages).toHaveLength(MAX_RETAINED);
    expect(timeline).toMatchObject({ hasOlder: true, hasNewer: true });
    // 800 to 1049 were loaded; the 200 oldest stay.
    expect(timeline.messages.at(-1)?.id).toBe(999);
  });

  it('lets the oldest go when newer pages pass the cap', () => {
    let timeline = fromAfter(pages(PAGE_SIZE, 1), 0);
    for (let page = 1; page <= 4; page += 1) {
      timeline = withNewer(timeline, pages(PAGE_SIZE, 1 + page * PAGE_SIZE));
    }
    expect(timeline).toMatchObject({ hasOlder: true, hasNewer: true });
    expect(timeline.messages[0]?.id).toBe(1 + PAGE_SIZE);
    expect(withNewer(timeline, pages(2, 1000)).hasNewer).toBe(false);
  });

  it('shows arrivals only at the live end, making room on the side the reader is not on', () => {
    const full = fromLatest(pages(MAX_RETAINED, 1));
    const following = withArrival(full, message(1000), true);
    expect(following.messages.at(-1)?.id).toBe(1000);
    expect(following).toMatchObject({ hasOlder: true, hasNewer: false });
    const reading = withArrival(full, message(1000), false);
    expect(reading.messages.at(-1)?.id).toBe(MAX_RETAINED);
    expect(reading.hasNewer).toBe(true);
    expect(withArrival(reading, message(1001), true)).toBe(reading);
  });

  it('jumps around a message, at the live end only if it reaches the newest', () => {
    expect(fromAround(pages(10, 1), 99)).toMatchObject({ hasOlder: false, hasNewer: false });
    expect(fromAround(pages(PAGE_SIZE, 1), 99)).toMatchObject({ hasOlder: true, hasNewer: true });
    expect(fromAround(pages(PAGE_SIZE, 50), PAGE_SIZE + 49).hasNewer).toBe(false);
    expect(fromAfter(pages(3, 8), 7)).toMatchObject({ hasOlder: true, hasNewer: false, after: 7 });
  });

  it('applies edits and deletions to loaded messages only', () => {
    const timeline = fromLatest(pages(3, 1));
    const edited = { ...message(2), content: 'edited' } satisfies Message;
    expect(findMessage(withUpdate(timeline, edited), 2)?.content).toBe('edited');
    expect(withUpdate(timeline, message(9))).toBe(timeline);
    expect(ids(withoutMessage(timeline, 2))).toEqual([1, 3]);
    expect(withoutMessage(timeline, 9)).toBe(timeline);
    expect(findMessage(timeline, 9)).toBeUndefined();
  });
});

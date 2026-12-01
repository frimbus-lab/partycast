import type { Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { createTranslator } from '../i18n/translate';
import { initialState } from '../store/server-state';
import { FakeClock } from '../test-support/clock';
import type { Arrival } from './announce';
import { ANNOUNCE_DELAY_MS, ArrivalQueue, GAP_MS_PER_CHARACTER, MIN_GAP_MS } from './arrival-queue';
import type { LiveEvent } from './live';

const members = [
  build('Member', { id: 1, nickname: 'Ana' }),
  build('Member', { id: 2, nickname: 'Bia' }),
];
const context = {
  t: createTranslator('en').t,
  state: { ...initialState, me: members[0], members: new Map(members.map((m) => [m.id, m])) },
};
const message = (id: number, content: string, authorId = 2): Message =>
  build('Message', { id, channelId: 1, authorId, content, mentions: [], attachments: undefined });
const created = (id: number, content: string, authorId?: number): LiveEvent => ({
  kind: 'created',
  message: message(id, content, authorId),
});

/** A queue on a fake clock, recording each batch it speaks as "id:text" entries. */
function queueWith() {
  const clock = new FakeClock();
  const spoken: string[][] = [];
  const queue = new ArrivalQueue(clock, (batch: readonly Arrival[]) => {
    const lines = batch.map(({ id, text }) => `${id}:${text}`);
    spoken.push(lines);
    return lines;
  });
  return { clock, spoken, queue };
}

describe('the arrival queue', () => {
  it('speaks a burst of others’ messages once, after a moment', () => {
    const { clock, spoken, queue } = queueWith();
    queue.heard(created(1, 'one'), context);
    clock.advance(ANNOUNCE_DELAY_MS / 2);
    queue.heard(created(2, 'mine', 1), context);
    queue.heard(created(3, 'three'), context);
    queue.heard(undefined, context);
    expect(spoken).toEqual([]);
    clock.advance(ANNOUNCE_DELAY_MS / 2);
    expect(spoken).toEqual([['1:one', '3:three']]);
  });

  it('drops a message deleted before it is spoken, and speaks an edit as edited', () => {
    const { clock, spoken, queue } = queueWith();
    queue.heard(created(1, 'oops'), context);
    queue.heard(created(2, 'typo'), context);
    queue.heard({ kind: 'deleted', id: 1 }, context);
    queue.heard({ kind: 'updated', message: message(2, 'fixed') }, context);
    queue.heard({ kind: 'updated', message: message(9, 'elsewhere') }, context);
    clock.advance(ANNOUNCE_DELAY_MS);
    expect(spoken).toEqual([['2:fixed']]);
    queue.heard(created(3, 'gone'), context);
    queue.heard({ kind: 'deleted', id: 3 }, context);
    clock.advance(MIN_GAP_MS);
    expect(spoken).toHaveLength(1);
  });

  it('waits until the last announcement was heard, gathering what arrives meanwhile', () => {
    const { clock, spoken, queue } = queueWith();
    const long = 'x'.repeat(120);
    queue.heard(created(1, long), context);
    clock.advance(ANNOUNCE_DELAY_MS);
    const heardIn = `1:${long}`.length * GAP_MS_PER_CHARACTER;
    expect(heardIn).toBeGreaterThan(MIN_GAP_MS);
    queue.heard(created(2, 'two'), context);
    queue.heard(created(3, 'three'), context);
    clock.advance(heardIn - 1);
    expect(spoken).toHaveLength(1);
    clock.advance(1);
    expect(spoken).toEqual([[`1:${long}`], ['2:two', '3:three']]);
    clock.advance(ANNOUNCE_DELAY_MS);
    queue.heard(created(4, 'four'), context);
    clock.advance(MIN_GAP_MS - ANNOUNCE_DELAY_MS - 1);
    expect(spoken).toHaveLength(2);
    clock.advance(1);
    expect(spoken).toHaveLength(3);
  });

  it('speaks nothing once stopped', () => {
    const { clock, spoken, queue } = queueWith();
    queue.heard(created(1, 'one'), context);
    queue.stop();
    clock.advance(MIN_GAP_MS);
    expect(spoken).toEqual([]);
    expect(clock.pending()).toEqual([]);
  });
});

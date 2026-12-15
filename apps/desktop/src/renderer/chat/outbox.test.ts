import { fc, test } from '@fast-check/vitest';
import type { Attachment, Message } from '@partycast/protocol';
import { build, buildList } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import {
  discarded,
  ECHO_WINDOW_SECONDS,
  echoed,
  emptyOutbox,
  nextToSend,
  type Outbox,
  queued,
  retrying,
  sending,
  settled,
} from './outbox';
import { fromLatest, type Timeline, withArrival } from './timeline';

const ME = 1;

/** One send's two deliveries, the HTTP answer and the realtime echo, in either order. */
interface Send {
  readonly content: string;
  readonly ok: boolean;
  /** Whether the echo arrives before the HTTP answer. */
  readonly echoFirst: boolean;
}

const sends = fc.array(
  fc.record({
    content: fc.constantFrom('hi', 'hello', 'gg'),
    ok: fc.boolean(),
    echoFirst: fc.boolean(),
  }),
  { maxLength: 8 },
);

interface World {
  outbox: Outbox;
  timeline: Timeline;
}

/** Sends everything, then delivers answers in the order given, as `useOutbox` would. */
function run(list: readonly Send[], order: readonly number[]) {
  const world: World = { outbox: emptyOutbox, timeline: fromLatest([]) };
  const created = list.map((send, index) => {
    world.outbox = sending(
      queued(world.outbox, send.content, `pending-${index}`, 1_000_000),
      `pending-${index}`,
      1_000_000,
    );
    return build('Message', {
      attachments: undefined,
      id: 100 + index,
      authorId: ME,
      content: send.content,
      createdAt: 1000,
    });
  });
  for (const index of order) {
    const send = list[index] as Send;
    const steps = deliveries(world, send, { index, message: created[index] as Message });
    for (const step of send.echoFirst ? [steps.echo, steps.http] : [steps.http, steps.echo]) {
      step();
    }
  }
  return { ...world, created };
}

/** The HTTP answer and the echo of one send, each applied to `world` when called. */
function deliveries(
  world: World,
  send: Send,
  { index, message }: { index: number; message: Message },
) {
  const arrive = () => {
    world.timeline = withArrival(world.timeline, message, true);
  };
  return {
    http: () => {
      const outcome = send.ok
        ? ({ ok: true, value: message } as const)
        : ({ ok: false, reason: 'unreachable' } as const);
      world.outbox = settled(world.outbox, `pending-${index}`, outcome);
      if (send.ok) {
        arrive();
      }
    },
    echo: () => {
      if (send.ok) {
        world.outbox = echoed(world.outbox, message, ME);
        arrive();
      }
    },
  };
}

describe('outbox reconciliation', () => {
  test.prop([
    sends.chain((list) =>
      fc.tuple(
        fc.constant(list),
        fc.shuffledSubarray([...list.keys()], { minLength: list.length }),
      ),
    ),
  ])('ends with each sent message shown once and only the failures pending', ([list, order]) => {
    const { outbox, timeline, created } = run(list, order);
    const sent = created.filter((_, index) => list[index]?.ok);
    expect(timeline.messages.map((message) => message.id)).toEqual(
      sent.map((message) => message.id),
    );
    expect(outbox.pending.every((pending) => pending.state === 'failed')).toBe(true);
    expect(outbox.pending).toHaveLength(list.filter((send) => !send.ok).length);
    expect([outbox.awaitingEcho.size, outbox.awaitingHttp.size]).toEqual([0, 0]);
  });

  it('queues, sends, marks a failure with its reason, retries and discards', () => {
    let outbox = queued(emptyOutbox, 'hi', 'a', 61_500);
    expect(outbox.pending).toEqual([
      { localId: 'a', content: 'hi', createdAt: 61, state: 'queued', attempts: 0 },
    ]);
    outbox = sending(outbox, 'a', 65_000);
    expect(outbox.pending[0]).toMatchObject({ state: 'sending', attempts: 1, sentAt: 65 });
    outbox = settled(outbox, 'a', { ok: false, reason: 'rate_limited' });
    expect(outbox.pending[0]).toMatchObject({
      state: 'failed',
      failure: { reason: 'rate_limited' },
    });
    outbox = retrying(outbox, 'a');
    expect(outbox.pending[0]).toEqual({
      localId: 'a',
      content: 'hi',
      createdAt: 61,
      state: 'queued',
      attempts: 1,
      sentAt: 65,
    });
    expect(retrying(outbox, 'b')).toEqual(outbox);
    expect(discarded(outbox, 'a').pending).toEqual([]);
  });

  it('lets an echo settle a copy whose HTTP answer was lost, so a retry cannot duplicate it', () => {
    const failed = settled(
      sending(queued(emptyOutbox, 'hi', 'a', 1_000_000), 'a', 1_000_000),
      'a',
      {
        ok: false,
        reason: 'unreachable',
      },
    );
    const echo = build('Message', {
      attachments: undefined,
      id: 7,
      authorId: ME,
      content: 'hi',
      createdAt: 1010,
    });
    expect(echoed(failed, echo, ME).pending).toEqual([]);
    // Long after the copy was written, the same words are another message.
    const later = { ...echo, createdAt: 1000 + ECHO_WINDOW_SECONDS + 1 };
    expect(echoed(failed, later, ME).pending).toEqual(failed.pending);
  });

  it('leaves identical messages still sending to their HTTP answers', () => {
    const queuedTwice = queued(queued(emptyOutbox, 'hi', 'a', 0), 'hi', 'b', 0);
    const twice = sending(sending(queuedTwice, 'a', 0), 'b', 0);
    const echo = build('Message', {
      attachments: undefined,
      id: 7,
      authorId: ME,
      content: 'hi',
      createdAt: 0,
    });
    expect(echoed(twice, echo, ME).pending).toBe(twice.pending);
  });

  it('matches the echo of a message sent long after it was written, by its latest send', () => {
    const hourLater = 3_600_000;
    const written = queued(emptyOutbox, 'hi', 'a', 0);
    const failed = settled(sending(written, 'a', hourLater), 'a', {
      ok: false,
      reason: 'unreachable',
    });
    const echo = build('Message', {
      attachments: undefined,
      id: 7,
      authorId: ME,
      content: 'hi',
      createdAt: 3_601,
    });
    expect(echoed(failed, echo, ME).pending).toEqual([]);
  });

  it('never lets an echo take a copy that was never sent', () => {
    const waiting = queued(emptyOutbox, 'hi', 'a', 0);
    const fromAnotherDevice = build('Message', {
      attachments: undefined,
      id: 7,
      authorId: ME,
      content: 'hi',
      createdAt: 0,
    });
    expect(echoed(waiting, fromAnotherDevice, ME)).toBe(waiting);
  });

  it('sends one message of a channel at a time, in the order written', () => {
    let outbox = queued(queued(emptyOutbox, 'one', 'a', 0), 'two', 'b', 0);
    expect(nextToSend(outbox)?.localId).toBe('a');
    outbox = sending(outbox, 'a', 0);
    expect(nextToSend(outbox)).toBeUndefined();
    outbox = settled(outbox, 'a', { ok: false, reason: 'invalid_message' });
    expect(nextToSend(outbox)?.localId).toBe('b');
    outbox = retrying(outbox, 'a');
    expect(nextToSend(outbox)?.localId).toBe('a');
  });

  it('ignores echoes of other members’ messages, and when no one is signed in', () => {
    const outbox = sending(queued(emptyOutbox, 'hi', 'a', 0), 'a', 0);
    // Inside the echo window, so only the author, the reader and the text tell them apart.
    const theirs = build('Message', {
      attachments: undefined,
      authorId: 2,
      content: 'hi',
      createdAt: 0,
    });
    expect(echoed(outbox, { ...theirs, authorId: ME }, ME).pending).toEqual([]);
    expect(echoed(outbox, theirs, ME)).toBe(outbox);
    expect(echoed(outbox, { ...theirs, authorId: ME }, undefined)).toBe(outbox);
    expect(echoed(outbox, { ...theirs, authorId: ME, content: 'other' }, ME)).toBe(outbox);
  });
});

describe('outbox reconciliation with files (ADR 0025)', () => {
  it('matches an echo only when it carries the same files', () => {
    const [one, two] = buildList('Attachment', 2) as [Attachment, Attachment];
    const copy = sending(queued(emptyOutbox, '', 'a', 1_000_000, [one]), 'a', 1_000_000);
    expect(copy.pending[0]?.attachments).toEqual([one]);
    const echo = (attachments: Attachment[]) =>
      build('Message', { id: 7, authorId: ME, content: '', createdAt: 1000, attachments });
    expect(echoed(copy, echo([two]), ME).pending).toHaveLength(1);
    expect(echoed(copy, echo([one]), ME).pending).toEqual([]);
  });
});

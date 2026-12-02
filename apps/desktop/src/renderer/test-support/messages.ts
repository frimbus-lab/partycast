// Message sequences as one channel's history holds them, from the @partycast/testing
// factories: ascending ids, non-decreasing times with gaps of every size, a few authors
// (and messages whose author left), some replies.

import { fc } from '@fast-check/vitest';
import type { Message } from '@partycast/protocol';
import { arbitrary } from '@partycast/testing';

const author = fc.option(fc.integer({ min: 1, max: 3 }), { nil: undefined, freq: 8 });
/** Seconds since the previous message: often grouped, sometimes hours or days later. */
const gap = fc.oneof(
  fc.integer({ min: 0, max: 600 }),
  fc.integer({ min: 0, max: 30_000 }),
  fc.integer({ min: 80_000, max: 200_000 }),
);

const entry = fc.record({
  message: arbitrary('Message'),
  author,
  gap,
  idStep: fc.integer({ min: 1, max: 3 }),
  reply: fc.boolean(),
});

/** A channel's messages, oldest first, starting at `firstId`. */
export function messageSequence(options: { maxLength?: number; firstId?: number } = {}) {
  return fc.array(entry, { maxLength: options.maxLength ?? 30 }).map((entries) => {
    let id = options.firstId ?? 1;
    let createdAt = 1_768_348_800;
    return entries.map(({ message, author: authorId, gap: seconds, idStep, reply }, index) => {
      id += index === 0 ? 0 : idStep;
      createdAt += seconds;
      // Files change a row's height; the scrolling tests are about text rows.
      const { authorId: _, replyTo: __, attachments: ___, ...rest } = message;
      const result: Message = { ...rest, id, channelId: 1, createdAt };
      if (authorId !== undefined) {
        result.authorId = authorId;
      }
      if (reply && index > 0) {
        result.replyTo = id - 1;
      }
      return result;
    });
  });
}

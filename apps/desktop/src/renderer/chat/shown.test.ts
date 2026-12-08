import type { Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import type { Overlay } from './actions/optimistic';
import type { Known } from './references';
import { referenceIn, shownDeleted, shownTimeline } from './shown';
import { fromLatest } from './timeline';

const message = (id: number, content = `message ${id}`) =>
  ({ ...build('Message', { id, channelId: 1, authorId: 1 }), content }) as Message;

const timeline = fromLatest([message(1), message(2), message(3)]);
const deletion = (key: number, messageId: number) => ({
  key,
  messageId,
  change: { kind: 'delete' as const },
  confirmed: false,
});

describe('shownTimeline', () => {
  it('lays the pending changes over the history, and is the history itself without any', () => {
    const edit = { kind: 'edit' as const, content: 'edited' };
    const overlay: Overlay = [{ key: 1, messageId: 2, change: edit, confirmed: false }];
    const shown = shownTimeline(timeline, overlay, { me: 1, now: 2_000_000_000 });
    expect(shown.messages.map(({ content }) => content)).toEqual([
      'message 1',
      'edited',
      'message 3',
    ]);
    expect(shown.messages[1]?.editedAt).toBe(2_000_000_000);
    expect(shown).toMatchObject({ hasOlder: timeline.hasOlder, hasNewer: timeline.hasNewer });
    expect(shownTimeline(timeline, [], { me: 1, now: 0 })).toBe(timeline);
  });
});

describe('shownDeleted', () => {
  const confirmed = [{ id: 2, createdAt: 20 }];

  it('is what the server confirmed while the member deletes nothing loaded', () => {
    expect(shownDeleted(confirmed, timeline, [])).toBe(confirmed);
    expect(shownDeleted(confirmed, timeline, [deletion(1, 9)])).toBe(confirmed);
  });

  it('adds the member’s own deletions on their way, each once, in order', () => {
    const overlay = [deletion(1, 3), deletion(2, 1), deletion(3, 2)];
    const shown = shownDeleted(confirmed, timeline, overlay);
    expect(shown.map(({ id }) => id)).toEqual([1, 2, 3]);
    expect(shown[0]?.createdAt).toBe(timeline.messages[0]?.createdAt);
  });
});

describe('referenceIn', () => {
  const known: Known = new Map([
    [7, { kind: 'message', message: message(7) }],
    [8, { kind: 'unavailable' }],
  ]);

  it('finds a loaded message first, then what is known, and waits for the rest', () => {
    const reference = referenceIn(timeline, known, []);
    expect(reference(2)).toEqual({ kind: 'message', message: timeline.messages[1] });
    expect(reference(7)).toEqual(known.get(7));
    expect(reference(8)).toEqual({ kind: 'unavailable' });
    expect(reference(9)).toEqual({ kind: 'loading' });
  });

  it('reads a message deleted here as deleted, loaded or not', () => {
    const deleted = [
      { id: 2, createdAt: 20 },
      { id: 7, createdAt: 70 },
    ];
    const reference = referenceIn(timeline, known, deleted);
    expect([reference(2), reference(7)]).toEqual([{ kind: 'deleted' }, { kind: 'deleted' }]);
  });
});

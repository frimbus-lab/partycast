import { fc, test } from '@fast-check/vitest';
import type { Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { messageSequence } from '../../test-support/messages';
import type { LiveEvent } from '../live';
import {
  applyOverlay,
  type Change,
  confirmed,
  dropped,
  emptyOverlay,
  type Overlay,
  observed,
  reacted,
  started,
} from './optimistic';

const context = { me: 1, now: 2_000_000_000 };
const message = (id: number, content = `message ${id}`) =>
  ({ ...build('Message', { id, channelId: 1, authorId: 1 }), content }) as Message;

/** A step of the member's changes, the server's answers and the realtime events. */
const step = fc.oneof(
  fc.record({ kind: fc.constant('edit' as const), pick: fc.nat() }),
  fc.record({ kind: fc.constant('delete' as const), pick: fc.nat() }),
  fc.record({
    kind: fc.constant('react' as const),
    pick: fc.nat(),
    emoji: fc.constantFrom('👍', '🎉'),
  }),
  fc.record({ kind: fc.constant('answer' as const), pick: fc.nat(), ok: fc.boolean() }),
  fc.record({ kind: fc.constant('deliver' as const) }),
);

interface Sent {
  readonly key: number;
  readonly messageId: number;
  readonly change: Change;
}

/**
 * The server, the client's timeline (as its events have reached it) and the overlay,
 * driven by the steps: the server applies a change when it answers, and its event is
 * delivered later, in order.
 */
class Simulation {
  server: Message[];
  timeline: Message[];
  overlay: Overlay = emptyOverlay;
  private readonly sent: Sent[] = [];
  private readonly events: LiveEvent[] = [];
  private key = 0;

  constructor(messages: readonly Message[]) {
    this.server = [...messages];
    this.timeline = [...messages];
  }

  /** Toggles the member's `emoji` on a message, as its reaction button does. */
  react(emoji: string, pick: number): void {
    const shown = this.shown();
    const target = shown[pick % Math.max(1, shown.length)];
    if (target) {
      const add = !reacted(target, emoji, context.me);
      this.start(
        { kind: 'react', emoji, add },
        this.timeline.findIndex((m) => m.id === target.id),
      );
    }
  }

  start(change: Change, pick: number): void {
    const target = this.timeline[pick % Math.max(1, this.timeline.length)];
    if (target) {
      this.key += 1;
      this.sent.push({ key: this.key, messageId: target.id, change });
      this.overlay = started(this.overlay, this.key, target.id, change);
    }
  }

  answer(pick: number, ok: boolean): void {
    const [request] = this.sent.splice(pick % Math.max(1, this.sent.length), 1);
    if (!request) {
      return;
    }
    const index = this.server.findIndex((m) => m.id === request.messageId);
    if (!ok || index === -1) {
      this.overlay = dropped(this.overlay, request.key);
      return;
    }
    this.overlay = confirmed(this.overlay, request.key);
    if (request.change.kind === 'delete') {
      this.server.splice(index, 1);
      this.events.push({ kind: 'deleted', id: request.messageId });
    } else {
      const updated = serverApplies(this.server[index] as Message, request.change);
      this.server[index] = updated;
      this.events.push({ kind: 'updated', message: updated });
    }
  }

  deliver(): void {
    const event = this.events.shift();
    if (!event || event.kind === 'removed') {
      return;
    }
    this.timeline =
      event.kind === 'deleted'
        ? this.timeline.filter((m) => m.id !== event.id)
        : this.timeline.map((m) => (m.id === event.message.id ? event.message : m));
    this.overlay = observed(this.overlay, event, context.me);
  }

  settleAll(): void {
    while (this.sent.length > 0) {
      this.answer(0, true);
    }
    while (this.events.length > 0) {
      this.deliver();
    }
  }

  shown(): readonly Message[] {
    return applyOverlay(this.timeline, this.overlay, context);
  }
}

const contentsOf = (messages: readonly Message[]) => messages.map((m) => [m.id, m.content]);

/** How the server applies an edit or the member's reaction (member 1). */
function serverApplies(message: Message, change: Exclude<Change, { kind: 'delete' }>): Message {
  if (change.kind === 'edit') {
    return { ...message, content: change.content };
  }
  const existing = message.reactions.find((reaction) => reaction.emoji === change.emoji);
  const others = (existing?.memberIds ?? []).filter((id) => id !== context.me);
  const memberIds = change.add ? [...others, context.me] : others;
  const reactions = existing
    ? message.reactions.map((r) => (r === existing ? { ...r, memberIds } : r))
    : [...message.reactions, { emoji: change.emoji, memberIds }];
  return { ...message, reactions: reactions.filter((reaction) => reaction.memberIds.length > 0) };
}

const reactionsOf = (messages: readonly Message[]) =>
  messages.map((m) => [m.id, m.reactions.filter((r) => r.memberIds.length > 0)]);

describe('optimistic edits, deletions and reactions', () => {
  test.prop([messageSequence({ maxLength: 12 }), fc.array(step, { maxLength: 40 })])(
    'show what the server will hold once every answer and event has arrived',
    (messages, steps) => {
      const simulation = new Simulation(messages);
      let edits = 0;
      for (const action of steps) {
        if (action.kind === 'edit') {
          edits += 1;
          simulation.start({ kind: 'edit', content: `edit ${edits}` }, action.pick);
        } else if (action.kind === 'delete') {
          simulation.start({ kind: 'delete' }, action.pick);
        } else if (action.kind === 'react') {
          simulation.react(action.emoji, action.pick);
        } else if (action.kind === 'answer') {
          simulation.answer(action.pick, action.ok);
        } else {
          simulation.deliver();
        }
        const ids = simulation.shown().map((m) => m.id);
        expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b));
        expect(ids.every((id) => simulation.timeline.some((m) => m.id === id))).toBe(true);
      }
      simulation.settleAll();
      expect(simulation.overlay).toEqual([]);
      expect(contentsOf(simulation.shown())).toEqual(contentsOf(simulation.server));
      expect(reactionsOf(simulation.shown())).toEqual(reactionsOf(simulation.server));
    },
  );

  test.prop([messageSequence({ maxLength: 12 }), fc.array(fc.nat(), { maxLength: 10 })])(
    'show the server’s messages again once every change is refused',
    (messages, picks) => {
      const simulation = new Simulation(messages);
      for (const pick of picks) {
        simulation.start(
          pick % 2 === 0 ? { kind: 'delete' } : { kind: 'edit', content: 'x' },
          pick,
        );
      }
      for (const pick of picks) {
        simulation.answer(pick, false);
      }
      expect(simulation.shown()).toBe(simulation.timeline);
    },
  );

  it('shows an edit and a deletion at once, before the server answers', () => {
    const messages = [message(1), message(2), message(3)];
    let overlay = started(emptyOverlay, 1, 2, { kind: 'edit', content: 'changed' });
    overlay = started(overlay, 2, 3, { kind: 'delete' });
    const shown = applyOverlay(messages, overlay, context);
    expect(contentsOf(shown)).toEqual([
      [1, 'message 1'],
      [2, 'changed'],
    ]);
    expect(shown[1]?.editedAt).toBe(context.now);
  });

  it('keeps an accepted edit until an event shows it, then lets the event speak', () => {
    let overlay = confirmed(started(emptyOverlay, 1, 2, { kind: 'edit', content: 'new' }), 1);
    const stale: LiveEvent = { kind: 'updated', message: message(2, 'old') };
    expect(observed(overlay, stale, 1)).toBe(overlay);
    overlay = observed(overlay, { kind: 'updated', message: message(2, 'new') }, 1);
    expect(overlay).toEqual([]);
  });

  it('keeps an unanswered edit even when an event already shows its content', () => {
    const overlay = started(emptyOverlay, 1, 2, { kind: 'edit', content: 'new' });
    expect(observed(overlay, { kind: 'updated', message: message(2, 'new') }, 1)).toBe(overlay);
  });

  it('adds and removes the member’s reaction at once, keeping the order of the others', () => {
    const base = {
      ...message(1),
      reactions: [
        { emoji: '👍', memberIds: [2] },
        { emoji: '🎉', memberIds: [1] },
      ],
    };
    let overlay = started(emptyOverlay, 1, 1, { kind: 'react', emoji: '👍', add: true });
    overlay = started(overlay, 2, 1, { kind: 'react', emoji: '🎉', add: false });
    overlay = started(overlay, 3, 1, { kind: 'react', emoji: '👀', add: true });
    overlay = started(overlay, 4, 1, { kind: 'react', emoji: '👀', add: true });
    const [shown] = applyOverlay([base], overlay, context);
    expect(shown?.reactions).toEqual([
      { emoji: '👍', memberIds: [2, 1] },
      { emoji: '👀', memberIds: [1] },
    ]);
    const anonymous = applyOverlay([base], overlay, { ...context, me: undefined });
    expect(anonymous[0]).toBe(base);
  });

  it('lets an accepted reaction go once an event shows it', () => {
    let overlay = confirmed(
      started(emptyOverlay, 1, 1, { kind: 'react', emoji: '👍', add: true }),
      1,
    );
    const without = { ...message(1), reactions: [] };
    expect(observed(overlay, { kind: 'updated', message: without }, 1)).toBe(overlay);
    expect(observed(overlay, { kind: 'updated', message: without }, undefined)).toBe(overlay);
    const withMine = { ...without, reactions: [{ emoji: '👍', memberIds: [1] }] };
    overlay = observed(overlay, { kind: 'updated', message: withMine }, 1);
    expect(overlay).toEqual([]);
  });

  it('forgets every change to a message once it is deleted', () => {
    let overlay = started(emptyOverlay, 1, 2, { kind: 'edit', content: 'new' });
    overlay = started(overlay, 2, 3, { kind: 'edit', content: 'other' });
    overlay = observed(overlay, { kind: 'deleted', id: 2 }, 1);
    expect(overlay.map((pending) => pending.messageId)).toEqual([3]);
    expect(dropped(overlay, 99)).toBe(overlay);
  });
});

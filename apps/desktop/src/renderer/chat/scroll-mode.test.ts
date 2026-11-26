import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  nextMode,
  openingMode,
  type ScrollEvent,
  type ScrollMode,
  scrollTarget,
  UNREAD_CONTEXT_PX,
} from './scroll-mode';

const mode = fc.constantFrom<ScrollMode>('unread', 'following', 'browsing');
const position = fc.record({ atBottom: fc.boolean(), atLiveEnd: fc.boolean() });
const event: fc.Arbitrary<ScrollEvent> = fc.oneof(
  fc.record({ type: fc.constant('open' as const), unread: fc.boolean() }),
  position.map((at) => ({ type: 'userScroll' as const, ...at })),
  position.map((at) => ({ type: 'settled' as const, ...at })),
  fc.constantFrom<ScrollEvent>(
    { type: 'jumpToPresent' },
    { type: 'jumpToUnread' },
    { type: 'jumpToMessage' },
  ),
);
const viewport = fc
  .record({
    scrollHeight: fc.integer({ min: 0, max: 20_000 }),
    clientHeight: fc.integer({ min: 1, max: 1_200 }),
    scrollTop: fc.nat({ max: 20_000 }),
  })
  .map((v) => ({
    ...v,
    scrollTop: Math.min(v.scrollTop, Math.max(0, v.scrollHeight - v.clientHeight)),
  }));
const run = (start: ScrollMode, events: readonly ScrollEvent[]) => events.reduce(nextMode, start);

describe('the scroll mode', () => {
  it('opens at the first unread message, or at the bottom when nothing is unread', () => {
    expect(openingMode(true)).toBe('unread');
    expect(openingMode(false)).toBe('following');
    expect(nextMode('browsing', { type: 'open', unread: true })).toBe('unread');
  });

  it('follows once the view settles at the live end, from the unread position or browsing', () => {
    expect(nextMode('unread', { type: 'settled', atBottom: true, atLiveEnd: true })).toBe(
      'following',
    );
    expect(nextMode('unread', { type: 'settled', atBottom: false, atLiveEnd: true })).toBe(
      'unread',
    );
    expect(nextMode('unread', { type: 'settled', atBottom: true, atLiveEnd: false })).toBe(
      'unread',
    );
    expect(nextMode('browsing', { type: 'settled', atBottom: true, atLiveEnd: true })).toBe(
      'following',
    );
    expect(nextMode('browsing', { type: 'settled', atBottom: true, atLiveEnd: false })).toBe(
      'browsing',
    );
  });

  test.prop([mode, fc.array(event, { maxLength: 20 })])(
    'follows after a jump to the present, whatever came before',
    (start, events) => {
      expect(run(start, [...events, { type: 'jumpToPresent' }])).toBe('following');
    },
  );

  test.prop([mode, position])(
    'browses after the reader scrolls anywhere but the live end, and follows there',
    (start, at) => {
      const next = nextMode(start, { type: 'userScroll', ...at });
      expect(next).toBe(at.atBottom && at.atLiveEnd ? 'following' : 'browsing');
    },
  );

  test.prop([mode, fc.array(event, { maxLength: 20 })])(
    'reaches following only by the live end, a jump to the present or opening with nothing unread',
    (start, events) => {
      let current = start;
      for (const step of events) {
        const next = nextMode(current, step);
        if (next === 'following' && current !== 'following') {
          const atEnd = 'atBottom' in step && step.atBottom && step.atLiveEnd;
          const allowed =
            atEnd || step.type === 'jumpToPresent' || (step.type === 'open' && !step.unread);
          expect(allowed).toBe(true);
        }
        current = next;
      }
    },
  );

  test.prop([mode, position])(
    'settling follows exactly at the live end, and never leaves following',
    (start, at) => {
      const next = nextMode(start, { type: 'settled', ...at });
      expect(next).toBe(at.atBottom && at.atLiveEnd ? 'following' : start);
    },
  );
});

describe('scrollTarget', () => {
  test.prop([viewport])('keeps a following view at the bottom', (v) => {
    const layout = { viewport: v, dividerTop: undefined, anchor: undefined, anchorTop: undefined };
    expect(scrollTarget('following', layout)).toBe(Math.max(0, v.scrollHeight - v.clientHeight));
  });

  test.prop([viewport, fc.nat({ max: 20_000 })])(
    'keeps the unread divider near the top, with context above, within the scroll range',
    (v, dividerTop) => {
      const layout = { viewport: v, dividerTop, anchor: undefined, anchorTop: undefined };
      const bottom = Math.max(0, v.scrollHeight - v.clientHeight);
      const target = scrollTarget('unread', layout);
      expect(target).toBe(Math.min(Math.max(0, dividerTop - UNREAD_CONTEXT_PX), bottom));
      expect(scrollTarget('unread', { ...layout, dividerTop: undefined })).toBe(bottom);
    },
  );

  test.prop([viewport, fc.integer({ min: 0, max: 5_000 }), fc.integer({ min: -400, max: 400 })])(
    'keeps a browsed row where it was when rows are added above it',
    (v, added, offset) => {
      const anchor = { key: 'message-7', offset };
      const anchorTop = v.scrollTop + offset + added;
      const grown = { ...v, scrollHeight: v.scrollHeight + added };
      const target = scrollTarget('browsing', {
        viewport: grown,
        dividerTop: 0,
        anchor,
        anchorTop,
      });
      const bottom = Math.max(0, grown.scrollHeight - grown.clientHeight);
      expect(target).toBe(Math.min(Math.max(0, v.scrollTop + added), bottom));
    },
  );

  it('leaves a browsed view alone without a remembered row', () => {
    const v = { scrollTop: 10, scrollHeight: 2000, clientHeight: 500 };
    const layout = { viewport: v, dividerTop: 0, anchor: undefined, anchorTop: undefined };
    expect(scrollTarget('browsing', layout)).toBeUndefined();
    const anchor = { key: 'message-1', offset: 0 };
    expect(scrollTarget('browsing', { ...layout, anchor })).toBeUndefined();
  });
});

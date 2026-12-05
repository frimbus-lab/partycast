import { describe, expect, it, vi } from 'vitest';

import { FakeClock } from '../../test-support/clock';
import {
  BlurHealth,
  CLEAR_BEATS,
  FRAME_BUDGET_MS,
  isSlow,
  SLOW_BEATS,
  STALL_MS,
} from './blur-health';

const QUICK = { frames: 24, busyMs: 24 * 16 };
const SLOW = { frames: 12, busyMs: 12 * 60 };

function setup() {
  const clock = new FakeClock();
  const watch = { failed: vi.fn(), slow: vi.fn() };
  const health = new BlurHealth(clock, watch);
  health.start();
  return { clock, watch, health };
}

/** Sends `count` heartbeats, a second apart, as the worker does. */
function beats(context: ReturnType<typeof setup>, beat: typeof QUICK, count: number): void {
  for (let i = 0; i < count; i += 1) {
    context.clock.advance(1_000);
    context.health.beat(beat);
  }
}

describe('a running blur’s health', () => {
  it('is slow only when frames take longer than the frame interval', () => {
    expect(FRAME_BUDGET_MS).toBeCloseTo(41.67, 1);
    expect(isSlow({ frames: 10, busyMs: 10 * FRAME_BUDGET_MS })).toBe(false);
    expect(isSlow({ frames: 10, busyMs: 10 * FRAME_BUDGET_MS + 1 })).toBe(true);
    // No frames is a camera that sent none, not a blur behind.
    expect(isSlow({ frames: 0, busyMs: 900 })).toBe(false);
  });

  it('says it is slow after enough slow heartbeats in a row, and quick again after enough quick', () => {
    const context = setup();
    beats(context, SLOW, SLOW_BEATS - 1);
    beats(context, QUICK, 1);
    beats(context, SLOW, SLOW_BEATS - 1);
    expect(context.watch.slow).not.toHaveBeenCalled();
    beats(context, SLOW, 1);
    expect(context.watch.slow).toHaveBeenCalledExactlyOnceWith(true);
    beats(context, QUICK, CLEAR_BEATS - 1);
    beats(context, SLOW, 1);
    beats(context, QUICK, CLEAR_BEATS);
    expect(context.watch.slow.mock.calls).toEqual([[true], [false]]);
    expect(context.watch.failed).not.toHaveBeenCalled();
  });

  it('fails once when the heartbeat stops', () => {
    const context = setup();
    beats(context, QUICK, 3);
    context.clock.advance(STALL_MS - 1);
    expect(context.watch.failed).not.toHaveBeenCalled();
    context.clock.advance(1);
    expect(context.watch.failed).toHaveBeenCalledOnce();
    context.health.fail();
    context.health.beat(SLOW);
    context.clock.advance(STALL_MS * 2);
    expect(context.watch.failed).toHaveBeenCalledOnce();
  });

  it('stops before it started, with nothing to clear', () => {
    const clock = new FakeClock();
    const watch = { failed: vi.fn(), slow: vi.fn() };
    new BlurHealth(clock, watch).stop();
    expect(clock.pending()).toEqual([]);
    expect(watch.failed).not.toHaveBeenCalled();
  });

  it('says nothing once stopped, and does not start again', () => {
    const context = setup();
    context.health.stop();
    context.health.start();
    context.clock.advance(STALL_MS * 2);
    context.health.fail();
    beats(context, SLOW, SLOW_BEATS);
    expect(context.watch.failed).not.toHaveBeenCalled();
    expect(context.watch.slow).not.toHaveBeenCalled();
    expect(context.clock.pending()).toEqual([]);
  });
});

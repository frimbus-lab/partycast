import type { ClientFrame } from '@partycast/protocol';
import { describe, expect, it, vi } from 'vitest';

import { FakeClock } from '../test-support/clock';
import {
  CATCH_UP_FALLBACK_MS,
  CHECK_AFTER_MS,
  Heartbeat,
  MIN_PING_GAP_MS,
  PING_INTERVAL_MS,
  PONG_TIMEOUT_MS,
  WATCH_INTERVAL_MS,
} from './heartbeat';

function setup(clock: FakeClock = new FakeClock()) {
  const sent: ClientFrame[] = [];
  const events = { onRoundTrip: vi.fn(), onCaughtUp: vi.fn(), onDead: vi.fn() };
  const heartbeat = new Heartbeat({ clock, send: (frame) => sent.push(frame), ...events });
  const answer = () => {
    const ping = sent.at(-1);
    if (ping?.type === 'ping') {
      heartbeat.receive(ping.nonce);
    }
  };
  return { clock, sent, heartbeat, answer, ...events };
}

describe('Heartbeat', () => {
  it('leaves the replay barrier out of the round trips, measured on the monotonic clock', () => {
    const clock = Object.assign(new FakeClock(), { monotonic: () => monotonic });
    let monotonic = 1_000;
    const { sent, heartbeat, answer, onRoundTrip, onCaughtUp } = setup(clock);
    heartbeat.start();
    monotonic += 900;
    answer();
    expect(onCaughtUp).toHaveBeenCalledOnce();
    expect(onRoundTrip).not.toHaveBeenCalled();
    clock.advance(PING_INTERVAL_MS);
    expect(sent).toHaveLength(2);
    monotonic += 35;
    answer();
    expect(onRoundTrip).toHaveBeenCalledExactlyOnceWith(35);
  });

  it('pings often while watched, never twice within a second, and back to the usual pace', () => {
    const { clock, sent, heartbeat, answer } = setup();
    heartbeat.start();
    answer();
    heartbeat.watch(true);
    heartbeat.watch(false);
    heartbeat.watch(true);
    clock.advance(MIN_PING_GAP_MS - 1);
    expect(sent).toHaveLength(1);
    clock.advance(1);
    expect(sent).toHaveLength(2);
    answer();
    clock.advance(WATCH_INTERVAL_MS);
    expect(sent).toHaveLength(3);
    answer();
    heartbeat.watch(false);
    clock.advance(PING_INTERVAL_MS - 1);
    expect(sent).toHaveLength(3);
    clock.advance(1);
    expect(sent).toHaveLength(4);
  });

  it('skips a check right after an answer, unless forced', () => {
    const { clock, sent, heartbeat, answer } = setup();
    heartbeat.start();
    answer();
    heartbeat.check();
    clock.advance(MIN_PING_GAP_MS);
    expect(sent).toHaveLength(1);
    heartbeat.check(true);
    clock.advance(0);
    expect(sent).toHaveLength(2);
    answer();
    clock.advance(CHECK_AFTER_MS);
    heartbeat.check();
    clock.advance(0);
    expect(sent).toHaveLength(3);
  });

  it('waits for the barrier of a server known to answer, and calls it dead without one', () => {
    const { clock, heartbeat, answer, onCaughtUp, onDead } = setup();
    heartbeat.start();
    answer();
    // A new connection to the same server: no fallback, however slow the replay.
    heartbeat.start();
    clock.advance(PONG_TIMEOUT_MS - 1);
    expect(onCaughtUp).toHaveBeenCalledOnce();
    clock.advance(1);
    expect(onDead).toHaveBeenCalledOnce();
    // Perhaps downgraded: the next connection falls back again.
    heartbeat.start();
    clock.advance(CATCH_UP_FALLBACK_MS);
    expect(onCaughtUp).toHaveBeenCalledTimes(2);
  });

  it('keeps waiting for a server that never answered, and pings on once it does', () => {
    const { clock, sent, heartbeat, answer, onCaughtUp, onDead } = setup();
    heartbeat.start();
    clock.advance(CATCH_UP_FALLBACK_MS);
    expect(onCaughtUp).toHaveBeenCalledOnce();
    clock.advance(PONG_TIMEOUT_MS * 3);
    expect([sent.length, onDead.mock.calls.length]).toEqual([1, 0]);
    answer();
    clock.advance(PING_INTERVAL_MS);
    expect(sent).toHaveLength(2);
    expect(onCaughtUp).toHaveBeenCalledOnce();
  });

  it('wraps the nonce within an unsigned 32-bit integer', () => {
    const { sent, heartbeat } = setup();
    (heartbeat as unknown as { nonce: number }).nonce = 0xffff_ffff;
    heartbeat.start();
    expect(sent.at(-1)).toEqual({ type: 'ping', nonce: 1 });
  });

  it('does nothing once stopped', () => {
    const { clock, sent, heartbeat, onDead } = setup();
    heartbeat.start();
    heartbeat.stop();
    heartbeat.check(true);
    clock.advance(PING_INTERVAL_MS * 4);
    expect(sent).toHaveLength(1);
    expect(onDead).not.toHaveBeenCalled();
  });
});

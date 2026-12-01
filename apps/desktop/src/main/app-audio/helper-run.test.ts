import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppAudioFailure } from '../../shared/app-audio';
import { fakeHelperPorts, helperFrames } from '../test-support/capture-helper';
import {
  FLOOD_ALLOWANCE_FRAMES,
  HelperRun,
  STALL_TIMEOUT_MS,
  START_TIMEOUT_MS,
  STOP_GRACE_MS,
} from './helper-run';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function start() {
  const ports = fakeHelperPorts();
  const events = {
    running: vi.fn<(pid: number) => void>(),
    audio: vi.fn<(position: number, flags: number, pcm: Uint8Array) => void>(),
    failed: vi.fn<(reason: AppAudioFailure) => void>(),
  };
  const run = new HelperRun(ports, events);
  const [helper] = ports.spawned;
  if (!helper) {
    throw new Error('nothing spawned');
  }
  return { run, events, helper };
}

describe('HelperRun', () => {
  it('passes on sound once the helper says hello', () => {
    const { run, events, helper } = start();
    helper.send(helperFrames.hello(77));
    expect(events.running).toHaveBeenCalledWith(77);
    expect(run.since).toBe(Date.now());
    vi.advanceTimersByTime(100);
    helper.send(helperFrames.audio(0, 480, 1), helperFrames.heartbeat());
    expect(events.audio).toHaveBeenCalledWith(0, 1, expect.any(Uint8Array));
    expect(events.audio.mock.calls[0]?.[2]).toHaveLength(480 * 4);
    expect(events.failed).not.toHaveBeenCalled();
  });

  it('stops by closing the helper’s input, and kills it if it lingers', () => {
    const { run, events, helper } = start();
    helper.send(helperFrames.hello());
    run.stop();
    expect(helper.inputClosed).toBe(true);
    expect(helper.killed).toBe(false);
    vi.advanceTimersByTime(STOP_GRACE_MS);
    expect(helper.killed).toBe(true);
    expect(events.failed).not.toHaveBeenCalled();
    run.stop();
  });

  it('does not kill a helper that exits when asked', () => {
    const { run, helper } = start();
    run.stop();
    helper.exit();
    vi.advanceTimersByTime(STOP_GRACE_MS);
    expect(helper.killed).toBe(false);
  });

  it('reports the reason the helper gives, once it exits', () => {
    const { events, helper } = start();
    helper.send(helperFrames.failure(5));
    expect(events.failed).not.toHaveBeenCalled();
    helper.exit();
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('accessDenied');
  });

  it('reports a helper that exits without a reason as crashed', () => {
    const { events, helper } = start();
    helper.send(helperFrames.hello());
    helper.exit();
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('crashed');
  });

  it('stops a helper that never says hello, or then falls silent, as stalled', () => {
    const silent = start();
    vi.advanceTimersByTime(START_TIMEOUT_MS);
    expect(silent.events.failed).toHaveBeenCalledWith('stalled');
    expect(silent.helper.inputClosed).toBe(true);
    const stalled = start();
    stalled.helper.send(helperFrames.hello());
    vi.advanceTimersByTime(STALL_TIMEOUT_MS - 1);
    stalled.helper.send(helperFrames.heartbeat());
    vi.advanceTimersByTime(STALL_TIMEOUT_MS - 1);
    expect(stalled.events.failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stalled.events.failed).toHaveBeenCalledExactlyOnceWith('stalled');
  });

  it.each([
    ['malformed output', [Uint8Array.of(0x58, 0x58)]],
    ['audio before hello', [helperFrames.audio(0, 4)]],
    ['another format', [helperFrames.hello(1, { sampleRate: 44_100, channels: 2, format: 1 })]],
    ['a second hello', [helperFrames.hello(), helperFrames.hello()]],
  ])('stops a helper that sends %s', (_case, chunks) => {
    const { events, helper } = start();
    helper.send(...chunks);
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('protocol');
    expect(helper.inputClosed).toBe(true);
    helper.send(helperFrames.audio(0, 4));
    expect(events.audio).not.toHaveBeenCalled();
  });

  it('stops a helper that sends sound faster than real time', () => {
    const { events, helper } = start();
    helper.send(helperFrames.hello());
    vi.advanceTimersByTime(1_000);
    // A second has passed: two seconds of sound fit the allowance, a little more does not.
    const second = 48_000;
    for (let sent = 0; sent < second + FLOOD_ALLOWANCE_FRAMES; sent += 12_000) {
      helper.send(helperFrames.audio(sent, 12_000));
    }
    expect(events.failed).not.toHaveBeenCalled();
    helper.send(helperFrames.audio(0, 4));
    expect(events.failed).toHaveBeenCalledWith('protocol');
  });
});

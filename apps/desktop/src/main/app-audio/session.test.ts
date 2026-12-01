import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppAudioChunk, AppAudioStatus } from '../../shared/app-audio';
import { type FakeHelper, fakeHelperPorts, helperFrames } from '../test-support/capture-helper';
import { AppAudioSession, RESTART_AFTER_MS } from './session';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function start() {
  const ports = fakeHelperPorts();
  const sink = {
    status: vi.fn<(status: AppAudioStatus) => void>(),
    chunk: vi.fn<(chunk: AppAudioChunk) => void>(),
  };
  const log = vi.fn<(message: string) => void>();
  const session = new AppAudioSession(ports, sink, log);
  const helper = (index: number) => {
    const spawned = ports.spawned[index];
    if (!spawned) {
      throw new Error(`no helper ${index}`);
    }
    return spawned;
  };
  return { session, sink, helper, ports, log };
}

/** Lets `ms` pass with the helper sending heartbeats, as a quiet one does. */
function quietly(helper: FakeHelper, ms: number): void {
  for (let passed = 0; passed < ms; passed += 1_000) {
    vi.advanceTimersByTime(1_000);
    helper.send(helperFrames.heartbeat());
  }
}

describe('AppAudioSession', () => {
  it('reports running, and marks the first sound of each run as starting over', () => {
    const { sink, helper, log } = start();
    helper(0).send(helperFrames.hello(9), helperFrames.audio(0, 4), helperFrames.audio(4, 4));
    expect(sink.status).toHaveBeenCalledWith({ state: 'running' });
    expect(log).toHaveBeenCalledWith('Capturing the sound of process 9');
    expect(sink.chunk.mock.calls.map(([chunk]) => chunk.flags)).toEqual([1, 0]);
  });

  it('starts a helper that crashed after running a while again, once', () => {
    const { sink, helper, ports } = start();
    helper(0).send(helperFrames.hello());
    quietly(helper(0), RESTART_AFTER_MS);
    helper(0).exit();
    expect(ports.spawned).toHaveLength(2);
    expect(sink.status).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'failed' }));
    helper(1).send(helperFrames.hello(), helperFrames.audio(0, 4));
    expect(sink.chunk.mock.calls.at(-1)?.[0].flags).toBe(1);
    quietly(helper(1), RESTART_AFTER_MS);
    helper(1).exit();
    expect(ports.spawned).toHaveLength(2);
    expect(sink.status).toHaveBeenLastCalledWith({ state: 'failed', reason: 'crashed' });
  });

  it('gives up at once on a helper that failed early, or for a reason', () => {
    const early = start();
    early.helper(0).send(helperFrames.hello());
    early.helper(0).exit();
    expect(early.ports.spawned).toHaveLength(1);
    expect(early.sink.status).toHaveBeenLastCalledWith({ state: 'failed', reason: 'crashed' });
    const exited = start();
    exited.helper(0).send(helperFrames.hello());
    quietly(exited.helper(0), RESTART_AFTER_MS);
    exited.helper(0).send(helperFrames.failure(8));
    exited.helper(0).exit();
    expect(exited.ports.spawned).toHaveLength(1);
    expect(exited.sink.status).toHaveBeenLastCalledWith({
      state: 'failed',
      reason: 'targetExited',
    });
    expect(exited.session.stopped).toBe(true);
  });

  it('reports nothing once stopped', () => {
    const { session, sink, helper } = start();
    session.stop();
    helper(0).exit();
    expect(helper(0).inputClosed).toBe(true);
    expect(sink.status).not.toHaveBeenCalled();
    expect(session.stopped).toBe(true);
  });
});

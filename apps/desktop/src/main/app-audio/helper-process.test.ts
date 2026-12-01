// The supervisor against a real child process: a fake helper executable, a Node.js script
// that speaks the helper's frames as the test tells it to, run by this Node.js.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AppAudioFailure } from '../../shared/app-audio';
import { helperFrames } from '../test-support/capture-helper';
import { spawnHelper } from './helper-process';
import { HelperRun } from './helper-run';

/** Writes the frames it is given in hex, then behaves as its mode says. */
const FAKE_HELPER = `
const [mode, ...frames] = process.argv.slice(2);
for (const hex of frames) process.stdout.write(Buffer.from(hex, 'hex'));
if (mode === 'crash') process.exit(3);
if (mode === 'linger') { process.stdin.resume(); process.stdin.on('end', () => {}); setInterval(() => {}, 1000); }
if (mode === 'polite') { process.stdin.resume(); process.stdin.on('end', () => process.exit(0)); }
`;

let dir: string;
let script: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partycast-helper-'));
  script = join(dir, 'fake-helper.cjs');
  await writeFile(script, FAKE_HELPER);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Starting a process can take seconds on a loaded machine. */
const WAIT = { timeout: 15_000 };

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

function run(mode: string, frames: Uint8Array[]) {
  const events = {
    running: vi.fn<(pid: number) => void>(),
    audio: vi.fn<(position: number, flags: number, pcm: Uint8Array) => void>(),
    failed: vi.fn<(reason: AppAudioFailure) => void>(),
  };
  let exited: () => void = () => undefined;
  const gone = new Promise<void>((resolve) => (exited = resolve));
  const helper = new HelperRun(
    {
      spawn: () => {
        const child = spawnHelper(process.execPath, [script, mode, ...frames.map(hex)]);
        child.onExit(exited);
        return child;
      },
      timers: { setTimeout, clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout) },
      now: () => Date.now(),
    },
    events,
  );
  return { helper, events, gone };
}

describe('the helper process', { timeout: 30_000 }, () => {
  it('streams sound, then stops when its input closes', async () => {
    const { helper, events, gone } = run('polite', [
      helperFrames.hello(5),
      helperFrames.audio(0, 480),
    ]);
    await vi.waitFor(() => expect(events.audio).toHaveBeenCalled(), WAIT);
    expect(events.running).toHaveBeenCalledWith(5);
    helper.stop();
    await gone;
    expect(events.failed).not.toHaveBeenCalled();
  });

  it('reports a crash, and the reason a failing helper gives', async () => {
    const crash = run('crash', [helperFrames.hello()]);
    await crash.gone;
    await vi.waitFor(() => expect(crash.events.failed).toHaveBeenCalledWith('crashed'), WAIT);
    const failing = run('crash', [helperFrames.failure(3)]);
    await failing.gone;
    await vi.waitFor(
      () => expect(failing.events.failed).toHaveBeenCalledWith('windowNotFound'),
      WAIT,
    );
  });

  it('kills a helper that will not stop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { helper, events, gone } = run('linger', [helperFrames.hello()]);
      await vi.waitFor(() => expect(events.running).toHaveBeenCalled(), WAIT);
      helper.stop();
      await vi.advanceTimersByTimeAsync(2_000);
      await gone;
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts a helper that cannot start as crashed', async () => {
    const events = { running: vi.fn(), audio: vi.fn(), failed: vi.fn() };
    const missing = join(dir, 'missing-helper');
    new HelperRun(
      {
        spawn: () => spawnHelper(missing, []),
        timers: { setTimeout, clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout) },
        now: () => Date.now(),
      },
      events,
    );
    await vi.waitFor(() => expect(events.failed).toHaveBeenCalledWith('crashed'), WAIT);
  });
});

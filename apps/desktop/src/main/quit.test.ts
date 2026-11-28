import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LEAVE_TIMEOUT_MS, QuitCoordinator } from './quit';
import { globalTimers } from './test-support/updates';

const timers = globalTimers;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('quitting', () => {
  it('leaves voice first, then quits again, letting that quit through', async () => {
    const leaveVoice = vi.fn(() => Promise.resolve());
    const quit = new QuitCoordinator({ leaveVoice, timers });
    const prevent = vi.fn();
    const again = vi.fn();
    expect(quit.quitting).toBe(false);
    quit.beforeQuit(prevent, again);
    expect(prevent).toHaveBeenCalledOnce();
    expect(quit.quitting).toBe(true);
    await vi.waitFor(() => expect(again).toHaveBeenCalledOnce());
    quit.beforeQuit(prevent, again);
    expect(prevent).toHaveBeenCalledOnce();
    expect(leaveVoice).toHaveBeenCalledOnce();
  });

  it('holds repeated quits while it leaves voice, quitting once', async () => {
    let left: () => void = () => undefined;
    const quit = new QuitCoordinator({
      leaveVoice: () => new Promise<void>((resolve) => (left = resolve)),
      timers,
    });
    const prevent = vi.fn();
    const again = vi.fn();
    quit.beforeQuit(prevent, again);
    quit.beforeQuit(prevent, again);
    expect(prevent).toHaveBeenCalledTimes(2);
    left();
    await vi.waitFor(() => expect(again).toHaveBeenCalledOnce());
  });

  it('quits anyway when the window does not answer in time', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const quit = new QuitCoordinator({ leaveVoice: () => new Promise(() => undefined), timers });
    const again = vi.fn();
    quit.beforeQuit(vi.fn(), again);
    await vi.advanceTimersByTimeAsync(LEAVE_TIMEOUT_MS);
    expect(again).toHaveBeenCalledOnce();
  });

  it('quits anyway when leaving voice fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const quit = new QuitCoordinator({
      leaveVoice: () => Promise.reject(new Error('renderer gone')),
      timers,
    });
    await quit.prepare();
    const prevent = vi.fn();
    quit.beforeQuit(prevent, vi.fn());
    expect(prevent).not.toHaveBeenCalled();
  });

  it('prepares once for an update, so the update’s own quit goes through', async () => {
    const leaveVoice = vi.fn(() => Promise.resolve());
    const quit = new QuitCoordinator({ leaveVoice, timers });
    await Promise.all([quit.prepare(), quit.prepare()]);
    await quit.prepare();
    expect(leaveVoice).toHaveBeenCalledOnce();
    expect(quit.quitting).toBe(true);
  });

  it('runs on after a quit that did not happen, and leaves voice again next time', async () => {
    const leaveVoice = vi.fn(() => Promise.resolve());
    const quit = new QuitCoordinator({ leaveVoice, timers });
    await quit.prepare();
    quit.resume();
    expect(quit.quitting).toBe(false);
    const prevent = vi.fn();
    quit.beforeQuit(prevent, vi.fn());
    expect(prevent).toHaveBeenCalledOnce();
    await quit.prepare();
    expect(leaveVoice).toHaveBeenCalledTimes(2);
  });

  it('never runs on once Electron’s quit is under way', async () => {
    const quit = new QuitCoordinator({ leaveVoice: () => Promise.resolve(), timers });
    await quit.prepare();
    quit.beforeQuit(vi.fn(), vi.fn());
    quit.resume();
    expect(quit.quitting).toBe(true);
  });
});

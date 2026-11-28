import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { globalTimers } from '../test-support/updates';
import { FAKE_LATEST, fakeUpdater, isTestScenario } from './fake';

const timers = globalTimers;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the end-to-end tests’ fake feed', () => {
  it('knows its scenarios only', () => {
    expect(isTestScenario('none')).toBe(true);
    expect(isTestScenario('available')).toBe(true);
    expect(isTestScenario('NONE')).toBe(false);
    expect(isTestScenario(undefined)).toBe(false);
  });

  it('is up to date, offline, or never answers', async () => {
    await expect(fakeUpdater('none', timers, vi.fn()).check()).resolves.toBeNull();
    await expect(fakeUpdater('offline', timers, vi.fn()).check()).rejects.toThrow();
    let answered = false;
    void fakeUpdater('hang', timers, vi.fn())
      .check()
      .then(() => {
        answered = true;
      });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(answered).toBe(false);
  });

  it('offers a release, downloads it in steps and installs it', async () => {
    const install = vi.fn();
    const updater = fakeUpdater('available', timers, install);
    await expect(updater.check()).resolves.toBe(FAKE_LATEST);
    const steps: number[] = [];
    const done = updater.download((percent) => steps.push(percent));
    await vi.runAllTimersAsync();
    await done;
    expect(steps).toEqual([0, 25, 50, 75, 100]);
    await updater.install();
    expect(install).toHaveBeenCalledOnce();
  });

  it('can fail to install, without quitting', async () => {
    const install = vi.fn();
    const updater = fakeUpdater('install-fails', timers, install);
    await expect(updater.check()).resolves.toBe(FAKE_LATEST);
    await expect(updater.install()).rejects.toThrow();
    expect(install).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { globalTimers, memoryRecord, ScriptedUpdater } from '../test-support/updates';
import { UpdateController } from './controller';
import {
  CHECK_EVERY_MS,
  CHECK_TIMEOUT_MS,
  DOWNLOAD_LIMIT_MS,
  FIRST_CHECK_MS,
  firstCheckDelay,
  type LaunchDeps,
  STALL_TIMEOUT_MS,
  updateAtLaunch,
} from './launch';
import type { UpdateRecord } from './record';

const timers = globalTimers;

function launchWith(record: Partial<UpdateRecord> = {}) {
  const updater = new ScriptedUpdater();
  const store = memoryRecord(record);
  const controller = new UpdateController({
    updater,
    version: '1.0.0',
    mode: 'automatic',
    now: () => 0,
    timers,
    busy: () => false,
    record: store,
    openRelease: vi.fn(),
    beforeInstall: () => Promise.resolve(),
    installFailed: () => undefined,
  });
  let skip: () => void = () => undefined;
  const skipped = new Promise<void>((resolve) => {
    skip = resolve;
  });
  const deps: LaunchDeps = { controller, record: store, timers, skipped };
  return { updater, store, controller, skip, launch: () => updateAtLaunch(deps) };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('updating at launch', () => {
  it('downloads a newer release and restarts into it', async () => {
    const { updater, store, launch } = launchWith();
    await expect(launch()).resolves.toBe('installing');
    expect(updater.installs).toBe(1);
    expect(store.get().attempted).toBe('2.0.0');
  });

  it('opens the app when there is nothing newer', async () => {
    const { updater, launch } = launchWith();
    updater.latest = null;
    await expect(launch()).resolves.toBe('open');
    expect(updater.downloads).toBe(0);
  });

  it('opens the app when the check fails, as offline', async () => {
    const { updater, launch } = launchWith();
    updater.failCheck = true;
    await expect(launch()).resolves.toBe('open');
  });

  it('opens the app once the check takes longer than the timeout', async () => {
    const { updater, launch } = launchWith();
    updater.holdCheck();
    const outcome = launch();
    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS);
    await expect(outcome).resolves.toBe('open');
    expect(updater.downloads).toBe(0);
  });

  it('opens the app when the download fails, remembering it, not as installed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { updater, store, launch } = launchWith();
    updater.failDownload = true;
    await expect(launch()).resolves.toBe('open');
    expect(updater.installs).toBe(0);
    expect(store.get()).toMatchObject({ attempted: null, failedDownload: '2.0.0' });
  });

  it('opens the app when the install fails, remembering the release it tried', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { updater, store, controller, launch } = launchWith();
    updater.failInstall = true;
    await expect(launch()).resolves.toBe('open');
    expect(store.get().attempted).toBe('2.0.0');
    expect(controller.status()).toMatchObject({ phase: 'ready', problem: 'install' });
  });

  it('opens the app when the download stops moving, letting it finish behind', async () => {
    const { updater, controller, launch } = launchWith();
    const held = updater.holdDownload();
    const outcome = launch();
    await vi.advanceTimersByTimeAsync(STALL_TIMEOUT_MS);
    await expect(outcome).resolves.toBe('open');
    held.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.status().phase).toBe('ready');
    expect(updater.installs).toBe(0);
  });

  it('keeps waiting while the download moves', async () => {
    const { updater, launch } = launchWith();
    const held = updater.holdDownload();
    const outcome = launch();
    await vi.advanceTimersByTimeAsync(STALL_TIMEOUT_MS - 1);
    updater.report(30);
    await vi.advanceTimersByTimeAsync(STALL_TIMEOUT_MS - 1);
    held.release();
    await expect(outcome).resolves.toBe('installing');
  });

  it('opens the app once the download takes longer than the limit, however it moves', async () => {
    const { updater, launch } = launchWith();
    updater.holdDownload();
    const outcome = launch();
    for (let elapsed = 0; elapsed < DOWNLOAD_LIMIT_MS; elapsed += STALL_TIMEOUT_MS - 1) {
      updater.report(elapsed % 100);
      await vi.advanceTimersByTimeAsync(STALL_TIMEOUT_MS - 1);
    }
    await expect(outcome).resolves.toBe('open');
  });

  it('opens the app at "Open now", letting the download finish behind', async () => {
    const { updater, controller, skip, launch } = launchWith();
    const held = updater.holdDownload();
    const outcome = launch();
    await vi.advanceTimersByTimeAsync(1_000);
    skip();
    await expect(outcome).resolves.toBe('open');
    held.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.status().phase).toBe('ready');
  });

  it('does not download again at launch a release whose download failed', async () => {
    const { updater, launch } = launchWith({ failedDownload: '2.0.0' });
    await expect(launch()).resolves.toBe('open');
    expect(updater.downloads).toBe(0);
  });

  it('never tries the same release twice at launch: no install loop', async () => {
    const { updater, launch } = launchWith({ attempted: '2.0.0' });
    await expect(launch()).resolves.toBe('open');
    expect(updater.downloads).toBe(0);
  });

  it('forgets an attempt that worked, since this is that version', async () => {
    const { store, updater, launch } = launchWith({ attempted: '1.0.0' });
    updater.latest = null;
    await launch();
    expect(store.get().attempted).toBeNull();
  });

  it('opens the app even if the controller itself fails', async () => {
    const { controller, store } = launchWith();
    const failing: LaunchDeps['controller'] = {
      status: controller.status,
      subscribe: controller.subscribe.bind(controller),
      install: () => controller.install(),
      check: (): Promise<string | null> => Promise.reject(new Error('broken')),
      download: () => Promise.reject(new Error('broken')),
    };
    await expect(updateAtLaunch({ controller: failing, record: store, timers })).resolves.toBe(
      'open',
    );
    const found = { ...failing, check: () => Promise.resolve('3.0.0') };
    await expect(updateAtLaunch({ controller: found, record: store, timers })).resolves.toBe(
      'open',
    );
  });
});

describe('the first check while running', () => {
  it('waits a full interval after a launch check that worked, and retries soon otherwise', async () => {
    const { updater, controller, launch } = launchWith();
    updater.latest = null;
    await launch();
    expect(firstCheckDelay(controller.status())).toBe(CHECK_EVERY_MS);
    const failed = launchWith();
    failed.updater.failCheck = true;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await failed.launch();
    expect(firstCheckDelay(failed.controller.status())).toBe(FIRST_CHECK_MS);
    expect(firstCheckDelay({ ...controller.status(), phase: 'checking' })).toBe(FIRST_CHECK_MS);
    expect(firstCheckDelay({ ...controller.status(), phase: 'idle' })).toBe(FIRST_CHECK_MS);
  });
});

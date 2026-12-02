import { describe, expect, it, vi } from 'vitest';

import type { InstallMode, UpdateStatus } from '../../shared/updates';
import { globalTimers, memoryRecord, ScriptedUpdater } from '../test-support/updates';
import { CHECK_LIMIT_MS, type ControllerPorts, UpdateController } from './controller';

function controllerWith(options: { mode?: InstallMode; busy?: boolean } = {}) {
  const state = { busy: options.busy ?? false };
  const updater = new ScriptedUpdater();
  const record = memoryRecord({ checkedAt: 5 });
  const ports: ControllerPorts = {
    updater,
    version: '1.0.0',
    mode: options.mode ?? 'automatic',
    now: () => 1_000,
    timers: globalTimers,
    busy: () => state.busy,
    record,
    openRelease: vi.fn(),
    beforeInstall: vi.fn(() => Promise.resolve()),
    installFailed: vi.fn(),
  };
  const controller = new UpdateController(ports);
  const phases: string[] = [];
  controller.subscribe(({ phase }) => phases.at(-1) !== phase && phases.push(phase));
  return { controller, updater, record, ports, phases, state };
}

describe('UpdateController', () => {
  it('starts idle, on the stable channel, with the last check it remembers', () => {
    const { controller } = controllerWith();
    expect(controller.status()).toEqual<UpdateStatus>({
      version: '1.0.0',
      channel: 'stable',
      mode: 'automatic',
      phase: 'idle',
      latest: null,
      checkedAt: 5,
      percent: null,
      problem: null,
    });
  });

  it('reports up to date, and remembers when it checked', async () => {
    const { controller, updater, record, phases } = controllerWith();
    updater.latest = null;
    await expect(controller.check()).resolves.toBeNull();
    expect(phases).toEqual(['checking', 'upToDate']);
    expect(controller.status().checkedAt).toBe(1_000);
    expect(record.get().checkedAt).toBe(1_000);
  });

  it('reports a newer version as available', async () => {
    const { controller } = controllerWith();
    await expect(controller.check()).resolves.toBe('2.0.0');
    expect(controller.status()).toMatchObject({ phase: 'available', latest: '2.0.0' });
  });

  it('checks once at a time', async () => {
    const { controller, updater } = controllerWith();
    const hold = updater.holdCheck();
    const first = controller.check();
    const second = controller.check();
    hold.release();
    expect(await first).toBe('2.0.0');
    expect(await second).toBe('2.0.0');
    expect(updater.checks).toBe(1);
  });

  it('keeps what it knew when a check fails, and says the check failed', async () => {
    const { controller, updater } = controllerWith();
    await controller.check();
    updater.failCheck = true;
    await expect(controller.check()).resolves.toBeNull();
    expect(controller.status()).toMatchObject({
      phase: 'available',
      latest: '2.0.0',
      problem: 'check',
    });
  });

  it('goes back to idle when the first check fails', async () => {
    const { controller, updater } = controllerWith();
    updater.failCheck = true;
    await controller.check();
    expect(controller.status()).toMatchObject({ phase: 'idle', problem: 'check' });
    updater.failCheck = false;
    await controller.check();
    expect(controller.status().problem).toBeNull();
  });

  it.each(['none', 'unavailable'] as const)(
    'does nothing where it cannot update (%s)',
    async (mode) => {
      const { controller, updater } = controllerWith({ mode });
      await expect(controller.check()).resolves.toBeNull();
      await controller.update();
      expect(updater.checks).toBe(0);
      expect(controller.status().phase).toBe('idle');
    },
  );

  it('downloads with progress, clamped to whole percents, until ready', async () => {
    const { controller, updater } = controllerWith();
    updater.progressSteps = [-5, 42.7, 120, Number.NaN];
    await controller.check();
    const percents: (number | null)[] = [];
    controller.subscribe((status) => percents.push(status.percent));
    await expect(controller.download()).resolves.toBe(true);
    expect(percents).toEqual([0, 42, 100, null]);
    expect(controller.status().phase).toBe('ready');
    await expect(controller.download()).resolves.toBe(true);
    expect(updater.downloads).toBe(1);
  });

  it('downloads nothing before a check found a release, or where install is manual', async () => {
    const manual = controllerWith({ mode: 'manual' });
    await manual.controller.check();
    await expect(manual.controller.download()).resolves.toBe(false);
    const fresh = controllerWith();
    await expect(fresh.controller.download()).resolves.toBe(false);
    expect(manual.updater.downloads + fresh.updater.downloads).toBe(0);
  });

  it('downloads once at a time, and does not check while it holds an update', async () => {
    const { controller, updater } = controllerWith();
    await controller.check();
    const hold = updater.holdDownload();
    const first = controller.download();
    const second = controller.download();
    await expect(controller.check()).resolves.toBe('2.0.0');
    hold.release();
    expect([await first, await second]).toEqual([true, true]);
    expect(updater.downloads).toBe(1);
    expect(updater.checks).toBe(1);
  });

  it('says a download failed, remembers it, and offers the release again', async () => {
    const { controller, updater, record } = controllerWith();
    updater.failDownload = true;
    await controller.check();
    await expect(controller.download()).resolves.toBe(false);
    expect(controller.status()).toMatchObject({
      phase: 'available',
      percent: null,
      problem: 'download',
    });
    expect(record.get().failedDownload).toBe('2.0.0');
    updater.failDownload = false;
    await expect(controller.download()).resolves.toBe(true);
    expect(record.get().failedDownload).toBeNull();
  });

  it('gives up on a check that never answers, so it does not stay checking', async () => {
    vi.useFakeTimers();
    try {
      const { controller, updater } = controllerWith();
      updater.holdCheck();
      const checked = controller.check();
      await vi.advanceTimersByTimeAsync(CHECK_LIMIT_MS);
      await expect(checked).resolves.toBeNull();
      expect(controller.status()).toMatchObject({ phase: 'idle', problem: 'check' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('downloads nothing while installing', async () => {
    const { controller, updater } = controllerWith();
    await controller.update();
    expect(controller.status().phase).toBe('installing');
    await expect(controller.download()).resolves.toBe(false);
    expect(updater.downloads).toBe(1);
  });
});

describe('the person’s Update', () => {
  it('checks, downloads, leaves voice and restarts into the new version', async () => {
    const { controller, updater, ports, phases } = controllerWith();
    await controller.update();
    expect(phases).toEqual(['checking', 'available', 'downloading', 'ready', 'installing']);
    expect(ports.beforeInstall).toHaveBeenCalledOnce();
    expect(updater.installs).toBe(1);
  });

  it('waits for "Restart to update" when a call is on once the download is ready', async () => {
    const { controller, updater } = controllerWith({ busy: true });
    await controller.update();
    expect(controller.status().phase).toBe('ready');
    expect(updater.installs).toBe(0);
    await controller.update();
    expect(updater.installs).toBe(1);
  });

  it.each(['manual', 'package'] as const)(
    'opens the release page where install is %s, downloading nothing',
    async (mode) => {
      const { controller, updater, ports } = controllerWith({ mode });
      await controller.update();
      expect(ports.openRelease).toHaveBeenCalledWith('2.0.0');
      await expect(controller.download()).resolves.toBe(false);
      expect(updater.downloads).toBe(0);
      expect(updater.installs).toBe(0);
    },
  );

  it('does nothing when there is nothing newer', async () => {
    const { controller, updater, ports } = controllerWith({ mode: 'manual' });
    updater.latest = null;
    await controller.update();
    expect(ports.openRelease).not.toHaveBeenCalled();
  });

  it('installs even if leaving voice fails', async () => {
    const { controller, updater, ports } = controllerWith();
    vi.mocked(ports.beforeInstall).mockRejectedValue(new Error('renderer gone'));
    await controller.update();
    expect(updater.installs).toBe(1);
  });

  it('installs only a downloaded release', async () => {
    const { controller, updater } = controllerWith();
    await expect(controller.install()).resolves.toBe(false);
    expect(updater.installs).toBe(0);
  });

  it('keeps the release ready after a failed install, says so, and runs on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { controller, updater, ports } = controllerWith({ busy: true });
    updater.failInstall = true;
    await controller.update();
    await expect(controller.install()).resolves.toBe(false);
    expect(controller.status()).toMatchObject({ phase: 'ready', problem: 'install' });
    expect(ports.installFailed).toHaveBeenCalledOnce();
    updater.failInstall = false;
    await expect(controller.install()).resolves.toBe(true);
    expect(controller.status().problem).toBeNull();
  });
});

describe('opening the app with a release downloaded', () => {
  async function ready(options: { busy?: boolean } = {}) {
    const setup = controllerWith({ busy: true });
    await setup.controller.background(true);
    setup.state.busy = options.busy ?? false;
    return setup;
  }

  it('restarts into it from the tray, with automatic updates on, as Discord does', async () => {
    const { controller, updater, record } = await ready();
    await expect(controller.installOnOpen(true, true)).resolves.toBe(true);
    expect(updater.installs).toBe(1);
    expect(record.get().attempted).toBe('2.0.0');
  });

  it('keeps it for later during a call or with unsent work', async () => {
    const { controller, updater } = await ready({ busy: true });
    await expect(controller.installOnOpen(true, true)).resolves.toBe(false);
    expect(updater.installs).toBe(0);
  });

  it('never restarts a window that was showing, or with automatic updates off', async () => {
    const { controller, updater } = await ready();
    await expect(controller.installOnOpen(true, false)).resolves.toBe(false);
    await expect(controller.installOnOpen(false, true)).resolves.toBe(false);
    expect(updater.installs).toBe(0);
  });

  it('never loops on a release whose install was tried or failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tried = await ready();
    await tried.record.update({ attempted: '2.0.0' });
    await expect(tried.controller.installOnOpen(true, true)).resolves.toBe(false);
    const failed = await ready();
    failed.updater.failInstall = true;
    await failed.controller.install();
    await failed.record.update({ attempted: null });
    await expect(failed.controller.installOnOpen(true, true)).resolves.toBe(false);
    expect(tried.updater.installs + failed.updater.installs).toBe(1);
  });

  it('does nothing with nothing downloaded', async () => {
    const { controller, updater } = controllerWith();
    await expect(controller.installOnOpen(true, true)).resolves.toBe(false);
    expect(updater.installs).toBe(0);
  });
});

describe('the one button of the tray', () => {
  it('checks, and downloads with automatic updates on', async () => {
    const { controller, updater } = controllerWith();
    await controller.next(false);
    expect(controller.status().phase).toBe('available');
    expect(updater.installs).toBe(0);
  });

  it('updates to a release found, as the settings do', async () => {
    const { controller, updater } = controllerWith();
    await controller.check();
    await controller.next(false);
    expect(updater.installs).toBe(1);
  });

  it('opens the release page on macOS', async () => {
    const { controller, ports } = controllerWith({ mode: 'manual' });
    await controller.next(true);
    await controller.next(true);
    expect(ports.openRelease).toHaveBeenCalledWith('2.0.0');
  });

  it('restarts into a downloaded release', async () => {
    const { controller, updater } = controllerWith({ busy: true });
    await controller.background(true);
    await controller.next(true);
    expect(updater.installs).toBe(1);
  });
});

describe('the background check', () => {
  it('downloads with automatic updates on, and never restarts on its own', async () => {
    const { controller, updater } = controllerWith();
    await controller.background(true);
    expect(controller.status().phase).toBe('ready');
    expect(updater.installs).toBe(0);
  });

  it('only checks with automatic updates off', async () => {
    const { controller, updater } = controllerWith();
    await controller.background(false);
    expect(controller.status().phase).toBe('available');
    expect(updater.downloads).toBe(0);
  });

  it('downloads nothing when up to date', async () => {
    const { controller, updater } = controllerWith();
    updater.latest = null;
    await controller.background(true);
    expect(updater.downloads).toBe(0);
  });
});

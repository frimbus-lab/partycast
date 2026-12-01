import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// electron and electron-updater, as far as the adapter uses them.
const mocks = await vi.hoisted(async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  const updater = Object.assign(new Emitter(), {
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
  });
  const app = Object.assign(new Emitter(), {
    releaseSingleInstanceLock: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    quit: vi.fn(),
  });
  const filter: {
    listener?: (details: { url: string }, done: (r: { cancel: boolean }) => void) => void;
  } = {};
  const updaterSession = {
    webRequest: { onBeforeRequest: vi.fn((listener) => Object.assign(filter, { listener })) },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  };
  const fromPartition = vi.fn(() => updaterSession);
  return { updater, app, filter, fromPartition };
});

vi.mock('electron', () => ({ app: mocks.app, session: { fromPartition: mocks.fromPartition } }));
vi.mock('electron-updater', () => ({ autoUpdater: mocks.updater }));

const { githubUpdater, INSTALL_TIMEOUT_MS, UPDATER_PARTITION } = await import('./electron-updater');

const { updater, app } = mocks;
const released = (version: string, isUpdateAvailable = true) => ({
  isUpdateAvailable,
  updateInfo: { version },
});

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  updater.removeAllListeners();
  app.removeAllListeners();
});

describe('electron-updater as the release feed', () => {
  it('takes stable releases only, never older, downloading only when asked', () => {
    githubUpdater(true);
    expect(updater).toMatchObject({
      autoDownload: false,
      autoInstallOnAppQuit: true,
      allowPrerelease: false,
      allowDowngrade: false,
      disableWebInstaller: true,
    });
  });

  it('only checks where the person installs updates, never installing on quit', async () => {
    const port = githubUpdater(false);
    expect(updater).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: false });
    updater.checkForUpdates.mockResolvedValue(released('2.0.0'));
    await expect(port.check()).resolves.toBe('2.0.0');
    await expect(port.download(() => undefined)).rejects.toThrow('does not install updates');
    await expect(port.install()).rejects.toThrow('does not install updates');
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('lets its own session reach GitHub’s release hosts only', () => {
    githubUpdater(true);
    expect(mocks.fromPartition).toHaveBeenCalledWith(UPDATER_PARTITION, { cache: false });
    const verdict = (url: string) => {
      let cancel: boolean | undefined;
      mocks.filter.listener?.({ url }, (result) => {
        cancel = result.cancel;
      });
      return cancel;
    };
    expect(verdict('https://github.com/frimbus-lab/partycast/releases.atom')).toBe(false);
    expect(verdict('https://release-assets.githubusercontent.com/x')).toBe(false);
    expect(verdict('https://example.com/latest.yml')).toBe(true);
    expect(verdict('http://github.com/x')).toBe(true);
  });

  it('reports a newer version, or none', async () => {
    const port = githubUpdater(true);
    updater.checkForUpdates.mockResolvedValue(released('2.0.0'));
    await expect(port.check()).resolves.toBe('2.0.0');
    updater.checkForUpdates.mockResolvedValue(released('1.0.0', false));
    await expect(port.check()).resolves.toBeNull();
  });

  it('counts a feed without releases as up to date, and other failures as failures', async () => {
    const port = githubUpdater(true);
    const none = Object.assign(new Error('No published versions'), {
      code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS',
    });
    updater.checkForUpdates.mockRejectedValue(none);
    await expect(port.check()).resolves.toBeNull();
    updater.checkForUpdates.mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED'));
    await expect(port.check()).rejects.toThrow('ERR_INTERNET_DISCONNECTED');
    updater.checkForUpdates.mockResolvedValue(null);
    await expect(port.check()).rejects.toThrow('not active');
  });

  it('reports download progress while downloading, and stops after', async () => {
    const port = githubUpdater(true);
    updater.downloadUpdate.mockImplementation(() => {
      updater.emit('download-progress', { percent: 42 });
      return Promise.resolve([]);
    });
    const progress = vi.fn();
    await port.download(progress);
    updater.emit('download-progress', { percent: 99 });
    expect(progress.mock.calls).toEqual([[42]]);
  });
});

/**
 * quitAndInstall as electron-updater 6.8.12's BaseUpdater runs it: ignored while
 * `quitAndInstallCalled` is set; on failure it emits `error` and clears the flag; on
 * success it keeps the flag and quits on the next tick. `install` is what it does.
 */
function scriptInstall(install: () => 'installed' | 'failed' | 'hangs') {
  const guarded = updater as typeof updater & { quitAndInstallCalled?: boolean };
  guarded.quitAndInstallCalled = false;
  updater.quitAndInstall.mockImplementation(() => {
    if (guarded.quitAndInstallCalled) {
      return;
    }
    guarded.quitAndInstallCalled = true;
    const outcome = install();
    if (outcome === 'failed') {
      updater.emit('error', new Error('EACCES: permission denied'));
      guarded.quitAndInstallCalled = false;
    } else if (outcome === 'installed') {
      queueMicrotask(() => app.emit('before-quit'));
    }
  });
  return guarded;
}

/** Runs `run` as if on `platform`. */
async function on(platform: NodeJS.Platform, run: () => Promise<void>) {
  const original = process.platform;
  Object.defineProperty(process, 'platform', { value: platform });
  try {
    await run();
  } finally {
    Object.defineProperty(process, 'platform', { value: original });
  }
}

describe('installing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    app.requestSingleInstanceLock.mockReturnValue(true);
  });

  it('resolves once the app starts quitting, lending the lock on Linux', async () => {
    await on('linux', async () => {
      const port = githubUpdater(true);
      scriptInstall(() => 'installed');
      await expect(port.install()).resolves.toBeUndefined();
      expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
      expect(app.releaseSingleInstanceLock).toHaveBeenCalled();
      expect(app.listenerCount('before-quit')).toBe(0);
      expect(updater.listenerCount('error')).toBe(0);
    });
  });

  it('keeps the lock elsewhere', async () => {
    await on('win32', async () => {
      const port = githubUpdater(true);
      scriptInstall(() => 'installed');
      await port.install();
      expect(app.releaseSingleInstanceLock).not.toHaveBeenCalled();
    });
  });

  it('does not time a slow install, only the wait for the quit after it', async () => {
    vi.useFakeTimers();
    const port = githubUpdater(true);
    scriptInstall(() => {
      // Moving the AppImage across disks takes a while, synchronously.
      vi.advanceTimersByTime(INSTALL_TIMEOUT_MS * 3);
      return 'installed';
    });
    await expect(port.install()).resolves.toBeUndefined();
  });

  it('rejects when electron-updater reports an error, taking the lock back on Linux', async () => {
    await on('linux', async () => {
      const port = githubUpdater(true);
      scriptInstall(() => 'failed');
      await expect(port.install()).rejects.toThrow('EACCES');
      expect(app.requestSingleInstanceLock).toHaveBeenCalled();
      expect(app.quit).not.toHaveBeenCalled();
    });
  });

  it('quits when a new copy took the lock while the install failed', async () => {
    await on('linux', async () => {
      const port = githubUpdater(true);
      scriptInstall(() => 'failed');
      app.requestSingleInstanceLock.mockReturnValue(false);
      await expect(port.install()).rejects.toThrow();
      expect(app.quit).toHaveBeenCalled();
    });
  });

  it('rejects when quitAndInstall throws', async () => {
    const port = githubUpdater(true);
    updater.quitAndInstall.mockImplementation(() => {
      throw new Error('spawn failed');
    });
    await expect(port.install()).rejects.toThrow('spawn failed');
  });

  it('rejects when the app does not quit in time, and never installs that copy twice', async () => {
    vi.useFakeTimers();
    const port = githubUpdater(true);
    let attempt = 0;
    scriptInstall(() => {
      attempt += 1;
      return 'hangs';
    });
    const first = expect(port.install()).rejects.toThrow('did not quit');
    await vi.advanceTimersByTimeAsync(INSTALL_TIMEOUT_MS);
    await first;
    const second = expect(port.install()).rejects.toThrow('did not quit');
    await vi.advanceTimersByTimeAsync(INSTALL_TIMEOUT_MS);
    await second;
    expect(attempt).toBe(1);
  });

  it('lets electron-updater try a failed install again', async () => {
    const port = githubUpdater(true);
    let attempt = 0;
    scriptInstall(() => (++attempt === 1 ? 'failed' : 'installed'));
    await expect(port.install()).rejects.toThrow('EACCES');
    await expect(port.install()).resolves.toBeUndefined();
    expect(attempt).toBe(2);
  });
});

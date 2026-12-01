// electron-updater as the controller's release feed (ADR 0014): GitHub Releases of
// frimbus-lab/partycast, read from `app-update.yml`, which electron-builder writes from
// its `publish` settings. electron-updater checks each download against the sha512 in
// `latest*.yml`. The Windows installer is not Authenticode-signed and its update config
// names no publisher, so electron-updater checks no signature there. Its requests go
// through its own session, which may reach GitHub's release hosts and nothing else.

import { app, session } from 'electron';
import { type AppUpdater, autoUpdater, type ProgressInfo } from 'electron-updater';

import type { UpdaterPort } from './controller';
import { errorSummary, isNoRelease, isUpdateRequestAllowed } from './policy';

/** electron-updater's own partition (`NET_SESSION_NAME` in its electronHttpExecutor). */
export const UPDATER_PARTITION = 'electron-updater';
/** An install that has not quit the app by now has failed. */
export const INSTALL_TIMEOUT_MS = 5_000;

/**
 * The feed; `installs` is whether this copy installs updates itself. Where the person
 * installs them (macOS, a Linux package) it only checks: electron-updater would install
 * a deb, rpm or pacman package with sudo, and the package manager owns those (ADR 0028).
 */
export function githubUpdater(installs: boolean): UpdaterPort {
  hardenUpdaterSession();
  const updater = configured(autoUpdater, installs);
  if (!installs) {
    return { check: () => check(updater), download: checkOnly, install: checkOnly };
  }
  return {
    check: () => check(updater),
    download: (progress) => download(updater, progress),
    install: () => install(updater),
  };
}

function checkOnly(): Promise<never> {
  return Promise.reject(new Error('This copy of PartyCast does not install updates itself'));
}

/** Stable releases only, downloaded on request, never older than this version. */
function configured(updater: AppUpdater, installs: boolean): AppUpdater {
  updater.autoDownload = false;
  // A release downloaded in the background installs when the person next quits.
  updater.autoInstallOnAppQuit = installs;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.fullChangelog = false;
  // The installer is the full package; never one that downloads the app itself.
  updater.disableWebInstaller = true;
  // One line each: its errors carry GitHub's response headers, cookies included.
  updater.logger = {
    info: (message?: unknown) => console.info(errorSummary(message)),
    warn: (message?: unknown) => console.warn(errorSummary(message)),
    error: (message?: unknown) => console.error(errorSummary(message)),
    debug: () => undefined,
  };
  return updater;
}

/** The newer version, or `null`, also when there is no release for this app yet. */
async function check(updater: AppUpdater): Promise<string | null> {
  try {
    const result = await updater.checkForUpdates();
    if (result === null) {
      throw new Error('The updater is not active in this copy of PartyCast');
    }
    return result.isUpdateAvailable ? result.updateInfo.version : null;
  } catch (error) {
    if (isNoRelease(error)) {
      console.info(`No release to update to: ${errorSummary(error)}`);
      return null;
    }
    throw error;
  }
}

async function download(updater: AppUpdater, progress: (percent: number) => void) {
  const listener = (info: ProgressInfo) => progress(info.percent);
  updater.on('download-progress', listener);
  try {
    await updater.downloadUpdate();
  } finally {
    updater.off('download-progress', listener);
  }
}

/**
 * Installs silently, as Discord does, then starts the new version. Resolves once the app
 * starts quitting; rejects when electron-updater reports an error, or when the app has
 * not started quitting `INSTALL_TIMEOUT_MS` after the installer ran. `quitAndInstall`
 * installs synchronously (an AppImage is moved into place, perhaps across disks) and
 * quits on the next tick, so only that wait is timed.
 */
function install(updater: AppUpdater): Promise<void> {
  return new Promise((resolve, reject) => {
    const watch = watchInstall(updater, resolve, reject);
    lendSingleInstanceLock();
    try {
      updater.quitAndInstall(true, true);
    } catch (error) {
      watch.settle(error);
    }
    watch.startTimer();
  });
}

/** Settles the install once: resolved at `before-quit`, rejected at an error or timeout. */
function watchInstall(updater: AppUpdater, resolve: () => void, reject: (error: Error) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  const quitting = () => settle();
  function settle(error?: unknown): void {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(timer);
    updater.off('error', settle);
    app.off('before-quit', quitting);
    if (error === undefined) {
      resolve();
      return;
    }
    afterFailedInstall();
    reject(error instanceof Error ? error : new Error(String(error)));
  }
  updater.once('error', settle);
  app.once('before-quit', quitting);
  const startTimer = () => {
    if (!settled) {
      timer = setTimeout(
        () => settle(new Error('The app did not quit to install')),
        INSTALL_TIMEOUT_MS,
      );
    }
  };
  return { settle, startTimer };
}

/** Linux: the new AppImage starts while this one exits; it must get the single-instance lock. */
function lendSingleInstanceLock(): void {
  if (process.platform === 'linux') {
    app.releaseSingleInstanceLock();
  }
}

/**
 * The app runs on after a failed install: takes the single-instance lock back, quitting
 * if a new copy took it. electron-updater itself lets a failed install be tried again;
 * after one that installed but never quit, it refuses to install twice, which is right:
 * the files may already be replaced.
 */
function afterFailedInstall(): void {
  if (process.platform === 'linux' && !app.requestSingleInstanceLock()) {
    console.warn('Another copy of PartyCast took over this profile; quitting');
    app.quit();
  }
}

/** The updater's session: HTTPS to GitHub's release hosts only, and no permissions. */
function hardenUpdaterSession(): void {
  const updates = session.fromPartition(UPDATER_PARTITION, { cache: false });
  updates.webRequest.onBeforeRequest((details, callback) => {
    const allowed = isUpdateRequestAllowed(details.url);
    if (!allowed) {
      console.warn(`Blocked an updater request to ${new URL(details.url).origin}`);
    }
    callback({ cancel: !allowed });
  });
  updates.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  updates.setPermissionCheckHandler(() => false);
}

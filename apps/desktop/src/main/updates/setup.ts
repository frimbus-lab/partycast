// Starts the updater (ADR 0014): picks the release feed for this copy of the app (GitHub,
// the e2e suite's fake, or none in development), restores what it remembers, tells
// every window each status, updates at launch behind the updater window, and checks
// every few hours. Covered by the e2e suite.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { app, BrowserWindow, shell } from 'electron';

import { IpcChannel } from '../../shared/api';
import type { UpdaterWindowRequest } from '../../shared/updater-window';
import { checksForUpdates, RELEASES_URL, releaseUrl } from '../../shared/updates';
import type { IpcServices } from '../ipc';
import { readOptionalFile, writePrivateFile } from '../private-file';
import { type ControllerPorts, UpdateController, type UpdaterPort } from './controller';
import { githubUpdater } from './electron-updater';
import { fakeUpdater, isTestScenario } from './fake';
import { CHECK_EVERY_MS, firstCheckDelay, type LaunchOutcome, updateAtLaunch } from './launch';
import { installMode } from './policy';
import { openRecord, type UpdateRecordStore } from './record';
import { UpdaterWindow } from './window';

const timers = { setTimeout, clearTimeout };

export interface UpdatesOptions {
  readonly profile: string;
  readonly automatic: () => boolean;
  readonly busy: () => boolean;
  /** Leaves voice before the app quits to install. */
  readonly beforeInstall: () => Promise<void>;
  /** The install failed and the app runs on. */
  readonly installFailed: () => void;
  readonly window: {
    readonly url: string;
    readonly trustedOrigin: string;
    readonly iconPath?: string;
    /** The language and theme to draw the launch window in. */
    readonly look: () => Omit<UpdaterWindowRequest, 'status'>;
  };
}

export interface Updates {
  readonly controller: UpdateController;
  /** What the renderer may ask (ipc.ts); release notes open only on GitHub. */
  readonly handlers: IpcServices['updates'];
  /** Updates before the main window opens; the launch window stays until `opened`. */
  launch(): Promise<LaunchOutcome>;
  /** The main window is up: closes the launch window and starts the regular checks. */
  opened(): void;
  /** Brings the launch window forward, for a second launch before the main window opens. */
  focus(): void;
  /** Opening the app restarts into a downloaded release when it may (ADR 0014). */
  installOnOpen(hidden: boolean): Promise<boolean>;
}

export async function startUpdates(options: UpdatesOptions): Promise<Updates> {
  const file = join(options.profile, 'updates.json');
  const record = await openRecord({
    read: () => readOptionalFile(file),
    write: (text) => writePrivateFile(file, text),
  });
  const controller = new UpdateController(controllerPorts(options, record));
  let skip: () => void = () => undefined;
  const skipped = new Promise<void>((resolve) => {
    skip = resolve;
  });
  const window = launchWindow(options, controller, () => skip());
  return {
    controller,
    handlers: rendererHandlers(controller),
    launch: async () => {
      if (controller.status().mode !== 'automatic' || !options.automatic()) {
        return 'open';
      }
      window.open();
      return updateAtLaunch({ controller, record, timers, skipped });
    },
    opened: () => {
      window.close();
      schedule(controller, options.automatic, firstCheckDelay(controller.status()));
    },
    focus: () => window.focus(),
    installOnOpen: (hidden) => controller.installOnOpen(options.automatic(), hidden),
  };
}

/** The launch window; it and every other window hear each status. */
function launchWindow(
  options: UpdatesOptions,
  controller: UpdateController,
  skip: () => void,
): UpdaterWindow {
  const window = new UpdaterWindow({
    skip,
    url: options.window.url,
    trustedOrigin: options.window.trustedOrigin,
    iconPath: options.window.iconPath,
    request: () => ({ ...options.window.look(), status: controller.status() }),
  });
  controller.subscribe((status) => {
    window.send(status);
    for (const open of BrowserWindow.getAllWindows()) {
      open.webContents.send(IpcChannel.updatesChanged, status);
    }
  });
  return window;
}

function controllerPorts(options: UpdatesOptions, record: UpdateRecordStore): ControllerPorts {
  const { mode, updater } = releaseFeed();
  return {
    updater,
    version: __PARTYCAST_VERSION__,
    mode,
    now: () => Date.now(),
    timers,
    busy: options.busy,
    record,
    openRelease: (version) => openOnGitHub(releaseUrl(version)),
    beforeInstall: options.beforeInstall,
    installFailed: options.installFailed,
  };
}

function rendererHandlers(controller: UpdateController): IpcServices['updates'] {
  return {
    status: controller.status,
    check: () => controller.check(),
    update: () => controller.update(),
    openReleaseNotes: () => {
      const { latest } = controller.status();
      openOnGitHub(latest === null ? RELEASES_URL : releaseUrl(latest));
    },
  };
}

function openOnGitHub(url: string): void {
  shell.openExternal(url).catch((error: unknown) => {
    console.warn('Could not open the release page', error);
  });
}

/** Does nothing: development builds, and copies that cannot update, never check. */
const INERT: UpdaterPort = {
  check: () => Promise.resolve(null),
  download: () => Promise.reject(new Error('Updates are off in development builds')),
  install: () => Promise.reject(new Error('Updates are off in development builds')),
};

/**
 * GitHub Releases in packaged builds; in unpackaged ones nothing, unless the e2e suite
 * names a fake scenario in `PARTYCAST_TEST_UPDATES`, which packaged builds ignore.
 */
function releaseFeed(): { mode: ControllerPorts['mode']; updater: UpdaterPort } {
  const scenario = app.isPackaged ? undefined : process.env.PARTYCAST_TEST_UPDATES;
  const testFeed = isTestScenario(scenario);
  const mode = installMode({
    platform: process.platform,
    packaged: app.isPackaged,
    packageType: app.isPackaged ? packageType() : undefined,
    appImage: process.env.APPIMAGE,
    appDir: process.env.APPDIR,
    execPath: process.execPath,
    testFeed,
  });
  // On standard output only; scripts/linux-package-test.sh reads it from each package.
  console.info(`Install mode: ${mode}`);
  if (testFeed) {
    return { mode, updater: fakeUpdater(scenario, timers, () => app.quit()) };
  }
  return { mode, updater: checksForUpdates(mode) ? githubUpdater(mode === 'automatic') : INERT };
}

/** `resources/package-type`, which only electron-builder's deb, rpm and pacman write. */
function packageType(): string | undefined {
  try {
    return readFileSync(join(process.resourcesPath, 'package-type'), 'utf8');
  } catch {
    return undefined;
  }
}

/** Checks every `CHECK_EVERY_MS`, the first time after `firstMs`. */
function schedule(controller: UpdateController, automatic: () => boolean, firstMs: number) {
  if (!checksForUpdates(controller.status().mode)) {
    return;
  }
  const run = () => {
    void controller.background(automatic());
  };
  setTimeout(() => {
    run();
    setInterval(run, CHECK_EVERY_MS);
  }, firstMs);
}

// The updater's state machine (ADR 0014): checking for a newer release, downloading it
// and restarting into it, one step at a time, with the status the settings, the title
// bar and the updater window show. Pure apart from its ports, so a fake updater tests it;
// `electron-updater.ts` adapts electron-updater, and `launch.ts` drives it at launch.

import {
  checksForUpdates,
  type InstallMode,
  installsByHand,
  type UpdatePhase,
  type UpdateStatus,
} from '../../shared/updates';
import { errorSummary } from './policy';
import type { UpdateRecordStore } from './record';
import { type Timers, within } from './timers';

/** A check that has not answered by now has failed, so the status never stays checking. */
export const CHECK_LIMIT_MS = 60_000;

/** The release feed and installer, as the controller sees them. */
export interface UpdaterPort {
  /** The newest release if it is newer than this version, or `null`; rejects on failure. */
  check(): Promise<string | null>;
  /** Downloads the release `check` found, verified, reporting 0–100; rejects on failure. */
  download(progress: (percent: number) => void): Promise<void>;
  /**
   * Quits, installs the downloaded release and starts it. Resolves once the app is on
   * its way out; rejects if the install failed and the app is still running.
   */
  install(): Promise<void>;
}

export interface ControllerPorts {
  readonly updater: UpdaterPort;
  readonly version: string;
  readonly mode: InstallMode;
  readonly now: () => number;
  readonly timers: Timers;
  /** Whether a restart would cut the person off: in voice, sharing or on camera. */
  readonly busy: () => boolean;
  readonly record: UpdateRecordStore;
  /** Opens a release's page in the browser, for a manual install. */
  readonly openRelease: (version: string) => void;
  /** Leaves voice before the app quits to install. */
  readonly beforeInstall: () => Promise<void>;
  /** The install failed and the app keeps running: closing the window may hide it again. */
  readonly installFailed: () => void;
}

type Listener = (status: UpdateStatus) => void;

/** Phases in which an update is already in hand, so checking again would add nothing. */
const HOLDING: readonly UpdatePhase[] = ['downloading', 'ready', 'installing'];

export class UpdateController {
  private current: UpdateStatus;
  private checking: Promise<string | null> | undefined;
  private downloading: Promise<boolean> | undefined;
  private readonly listeners = new Set<Listener>();

  constructor(private readonly ports: ControllerPorts) {
    this.current = {
      version: ports.version,
      channel: 'stable',
      mode: ports.mode,
      phase: 'idle',
      latest: null,
      checkedAt: ports.record.get().checkedAt,
      percent: null,
      problem: null,
    };
  }

  readonly status = (): UpdateStatus => this.current;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Looks for a newer release, one check at a time; resolves with it or `null`, never rejects. */
  check(): Promise<string | null> {
    if (!checksForUpdates(this.ports.mode)) {
      return Promise.resolve(null);
    }
    if (HOLDING.includes(this.current.phase)) {
      return Promise.resolve(this.current.latest);
    }
    this.checking ??= this.runCheck().finally(() => {
      this.checking = undefined;
    });
    return this.checking;
  }

  /**
   * Downloads the release found, one download at a time; resolves whether it is ready to
   * install. Only where the app installs updates itself.
   */
  download(): Promise<boolean> {
    if (this.current.phase === 'ready') {
      return Promise.resolve(true);
    }
    const { mode } = this.ports;
    if (
      mode !== 'automatic' ||
      this.current.latest === null ||
      this.current.phase === 'installing'
    ) {
      return Promise.resolve(false);
    }
    this.downloading ??= this.runDownload().finally(() => {
      this.downloading = undefined;
    });
    return this.downloading;
  }

  /**
   * The person's "Update": where they install by hand (macOS, a Linux package) it opens
   * the release page; otherwise it downloads
   * and restarts into the new version, unless they are in a call by the time it is ready,
   * when it waits for "Restart to update" or the next quit.
   */
  async update(): Promise<void> {
    if (this.current.phase === 'ready') {
      await this.install();
      return;
    }
    const latest = this.current.latest ?? (await this.check());
    if (latest === null) {
      return;
    }
    if (installsByHand(this.ports.mode)) {
      this.ports.openRelease(latest);
      return;
    }
    if ((await this.download()) && !this.ports.busy()) {
      await this.install();
    }
  }

  /**
   * The tray's and the title bar's one button: restarts into a downloaded release,
   * updates to one found (`update`), or else checks as the regular check does.
   */
  async next(automatic: boolean): Promise<void> {
    const { phase } = this.current;
    if (phase === 'ready' || phase === 'available') {
      return this.update();
    }
    return this.background(automatic);
  }

  /**
   * Restarts into the downloaded release: leaves voice, then quits to install. Resolves
   * whether the app is quitting to install; after a failed install the release is ready
   * again, with the problem shown, and the app runs on.
   */
  async install(): Promise<boolean> {
    if (this.current.phase !== 'ready') {
      return false;
    }
    this.set({ phase: 'installing', problem: null });
    await this.ports.beforeInstall().catch((error: unknown) => {
      console.warn('Could not leave voice before installing the update', errorSummary(error));
    });
    try {
      await this.ports.updater.install();
      return true;
    } catch (error) {
      console.error(`Could not install the update: ${errorSummary(error)}`);
      this.ports.installFailed();
      this.set({ phase: 'ready', problem: 'install' });
      return false;
    }
  }

  /**
   * Opening the app (a second launch, the tray, the dock) while its window was hidden or
   * closed restarts into a downloaded release with automatic updates on, as Discord
   * does; never during a call or with unsent work, and never into a release whose install
   * failed or was already tried, which the Windows installer can only fail after the app
   * quit. The try is remembered first. Resolves whether the app is quitting to install;
   * otherwise the window should show.
   */
  async installOnOpen(automatic: boolean, hidden: boolean): Promise<boolean> {
    const { phase, problem, latest } = this.current;
    const tried = latest === null || this.ports.record.get().attempted === latest;
    const eligible =
      automatic &&
      hidden &&
      this.ports.mode === 'automatic' &&
      phase === 'ready' &&
      problem !== 'install' &&
      !tried &&
      !this.ports.busy();
    if (!eligible) {
      return false;
    }
    await this.ports.record.update({ attempted: latest });
    return this.install();
  }

  /**
   * The check every few hours while running. With automatic updates on, a release found
   * is downloaded too; it installs on "Restart to update" or the next quit, never on its own.
   */
  async background(automatic: boolean): Promise<void> {
    const latest = await this.check();
    if (latest !== null && automatic) {
      await this.download();
    }
  }

  private async runCheck(): Promise<string | null> {
    this.set({ phase: 'checking' });
    try {
      const latest = await within(
        this.ports.updater.check(),
        CHECK_LIMIT_MS,
        this.ports.timers,
        () => {
          throw new Error('The check did not answer in time');
        },
      );
      this.checked({ phase: latest === null ? 'upToDate' : 'available', latest, problem: null });
      return latest;
    } catch (error) {
      console.warn(`Could not check for updates: ${errorSummary(error)}`);
      const phase = this.current.latest === null ? 'idle' : 'available';
      this.checked({ phase, problem: 'check' });
      return null;
    }
  }

  private checked(change: Partial<UpdateStatus>): void {
    const checkedAt = this.ports.now();
    this.set({ ...change, checkedAt });
    void this.ports.record.update({ checkedAt });
  }

  private async runDownload(): Promise<boolean> {
    this.set({ phase: 'downloading', percent: 0, problem: null });
    try {
      await this.ports.updater.download((percent) => this.progress(percent));
      this.set({ phase: 'ready', percent: null });
      void this.ports.record.update({ failedDownload: null });
      return true;
    } catch (error) {
      console.warn(`Could not download the update: ${errorSummary(error)}`);
      this.set({ phase: 'available', percent: null, problem: 'download' });
      void this.ports.record.update({ failedDownload: this.current.latest });
      return false;
    }
  }

  private progress(percent: number): void {
    const value = Math.min(100, Math.max(0, Math.floor(percent)));
    if (
      this.current.phase === 'downloading' &&
      Number.isFinite(percent) &&
      value !== this.current.percent
    ) {
      this.set({ percent: value });
    }
  }

  private set(change: Partial<UpdateStatus>): void {
    this.current = { ...this.current, ...change };
    for (const listener of this.listeners) {
      listener(this.current);
    }
  }
}

// Updating at launch, as Discord does (ADR 0014): with automatic updates on, before the
// main window opens, check for a release; if there is one, download it and restart into
// it. Never blocks start for long and never loops: the app simply opens after a check
// that fails or takes longer than `checkTimeoutMs`, a download that stops moving for
// `stallMs` or runs past `downloadLimitMs`, the person's "Open now", or a release whose
// download failed before or whose install the last launch already tried.

import type { UpdateStatus } from '../../shared/updates';
import type { UpdateController } from './controller';
import type { UpdateRecordStore } from './record';
import { type Timers, within } from './timers';

export type { Timers } from './timers';

/** How long the check may take before the app opens without it. */
export const CHECK_TIMEOUT_MS = 10_000;
/** How long a download may go without progress before the app opens anyway. */
export const STALL_TIMEOUT_MS = 15_000;
/** The longest the launch window waits for a download that keeps moving. */
export const DOWNLOAD_LIMIT_MS = 3 * 60 * 1000;
/** How often a running app looks for a new release. */
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
/** The first check of a session whose launch did not check successfully waits this long. */
export const FIRST_CHECK_MS = 30_000;

export interface LaunchDeps {
  readonly controller: Pick<
    UpdateController,
    'check' | 'download' | 'install' | 'subscribe' | 'status'
  >;
  readonly record: UpdateRecordStore;
  readonly timers: Timers;
  /** Settles when the person chooses "Open now" in the launch window. */
  readonly skipped?: Promise<void>;
  readonly checkTimeoutMs?: number;
  readonly stallMs?: number;
  readonly downloadLimitMs?: number;
}

export type LaunchOutcome = 'open' | 'installing';

/**
 * Updates before the app opens, where the app installs updates itself and the person
 * left automatic updates on; resolves `installing` when the app is quitting to install.
 */
export async function updateAtLaunch(deps: LaunchDeps): Promise<LaunchOutcome> {
  const { controller, record } = deps;
  forgetInstalledAttempt(record, controller.status().version);
  const timeout = deps.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
  const latest = await within(controller.check(), timeout, deps.timers, () => null).catch(
    () => null,
  );
  if (latest === null || !worthDownloading(record, latest)) {
    return 'open';
  }
  if ((await downloadBeforeOpening(deps)) !== 'ready') {
    return 'open';
  }
  // Remembered before quitting, so the next launch knows this release was tried.
  await record.update({ attempted: latest });
  return (await controller.install()) ? 'installing' : 'open';
}

/** Not a release whose install the last launch tried, nor whose download failed. */
function worthDownloading(record: UpdateRecordStore, latest: string): boolean {
  const { attempted, failedDownload } = record.get();
  if (attempted === latest || failedDownload === latest) {
    console.warn(`Version ${latest} failed before; not updating to it at launch`);
    return false;
  }
  return true;
}

/**
 * When the running app first checks: a full interval after a launch check that
 * succeeded; soon after one that failed, timed out or did not happen.
 */
export function firstCheckDelay({ phase, problem }: UpdateStatus): number {
  const checked = phase !== 'idle' && phase !== 'checking' && problem !== 'check';
  return checked ? CHECK_EVERY_MS : FIRST_CHECK_MS;
}

/** Running the version the last launch tried to install means it worked. */
function forgetInstalledAttempt(record: UpdateRecordStore, version: string): void {
  if (record.get().attempted === version) {
    void record.update({ attempted: null });
  }
}

type DownloadOutcome = 'ready' | 'failed' | 'stalled' | 'skipped';

/**
 * Downloads the release, giving up waiting once progress stops for `stallMs`, after
 * `downloadLimitMs` in all, or at "Open now". The download itself carries on; when it
 * finishes, the release installs on the next quit.
 */
function downloadBeforeOpening(deps: LaunchDeps): Promise<DownloadOutcome> {
  const { controller, timers } = deps;
  const stallMs = deps.stallMs ?? STALL_TIMEOUT_MS;
  return new Promise((resolve) => {
    let stall = timers.setTimeout(() => finish('stalled'), stallMs);
    const limit = timers.setTimeout(
      () => finish('stalled'),
      deps.downloadLimitMs ?? DOWNLOAD_LIMIT_MS,
    );
    let percent: number | null = null;
    const unsubscribe = controller.subscribe((status: UpdateStatus) => {
      if (status.percent !== null && status.percent !== percent) {
        percent = status.percent;
        timers.clearTimeout(stall);
        stall = timers.setTimeout(() => finish('stalled'), stallMs);
      }
    });
    function finish(outcome: DownloadOutcome) {
      timers.clearTimeout(stall);
      timers.clearTimeout(limit);
      unsubscribe();
      resolve(outcome);
    }
    void deps.skipped?.then(() => finish('skipped'));
    controller.download().then(
      (ready) => finish(ready ? 'ready' : 'failed'),
      () => finish('failed'),
    );
  });
}

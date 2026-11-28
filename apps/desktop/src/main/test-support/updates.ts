// A release feed the updater tests script step by step, and an update record in memory.

import type { UpdaterPort } from '../updates/controller';
import { EMPTY_RECORD, type UpdateRecord, type UpdateRecordStore } from '../updates/record';

/** A gate a test opens when it is ready for the held call to finish. */
function gate() {
  let release: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opened, release };
}

/** The global timers, which `vi.useFakeTimers()` replaces, as a timers port. */
export const globalTimers = {
  setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class ScriptedUpdater implements UpdaterPort {
  latest: string | null = '2.0.0';
  failCheck = false;
  failDownload = false;
  failInstall = false;
  progressSteps: readonly number[] = [50, 100];
  checks = 0;
  downloads = 0;
  installs = 0;
  private checkGate: Promise<void> = Promise.resolve();
  private downloadGate: Promise<void> = Promise.resolve();

  holdCheck() {
    const held = gate();
    this.checkGate = held.opened;
    return held;
  }

  holdDownload() {
    const held = gate();
    this.downloadGate = held.opened;
    return held;
  }

  async check(): Promise<string | null> {
    this.checks += 1;
    await this.checkGate;
    if (this.failCheck) {
      throw new Error('offline');
    }
    return this.latest;
  }

  /** Reports progress on the download in flight, as electron-updater does. */
  report: (percent: number) => void = () => undefined;

  async download(progress: (percent: number) => void): Promise<void> {
    this.downloads += 1;
    this.report = progress;
    await this.downloadGate;
    if (this.failDownload) {
      throw new Error('sha512 checksum mismatch');
    }
    for (const step of this.progressSteps) {
      progress(step);
    }
  }

  install(): Promise<void> {
    this.installs += 1;
    return this.failInstall
      ? Promise.reject(new Error('EACCES: permission denied'))
      : Promise.resolve();
  }
}

export function memoryRecord(initial: Partial<UpdateRecord> = {}): UpdateRecordStore {
  let record: UpdateRecord = { ...EMPTY_RECORD, ...initial };
  return {
    get: () => record,
    update: (change) => {
      record = { ...record, ...change };
      return Promise.resolve();
    },
  };
}

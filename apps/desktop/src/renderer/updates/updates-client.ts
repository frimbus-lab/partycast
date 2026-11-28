// The update status as the renderer shows it (ADR 0014): loaded from the main process,
// which checks, downloads and installs, and replaced by every change it reports. Views
// read it through `useSyncExternalStore`.

import type { DesktopApi } from '../../shared/api';
import type { UpdateStatus } from '../../shared/updates';
import { Listeners } from '../app/listeners';

/** Until the main process answers: nothing known, nothing offered. */
export const UNKNOWN_STATUS: UpdateStatus = {
  version: '',
  channel: 'stable',
  mode: 'none',
  phase: 'idle',
  latest: null,
  checkedAt: null,
  percent: null,
  problem: null,
};

export class UpdatesClient {
  private status: UpdateStatus = UNKNOWN_STATUS;
  private readonly listeners = new Listeners();
  private following = false;
  private reported = false;

  constructor(private readonly bridge: DesktopApi['updates']) {}

  readonly get = (): UpdateStatus => this.status;

  readonly subscribe = this.listeners.add;

  /** Loads the status and follows every change; a failure leaves it unknown, logged. */
  async load(): Promise<void> {
    if (!this.following) {
      this.following = true;
      this.bridge.onChange((status) => {
        this.reported = true;
        this.set(status);
      });
    }
    try {
      const status = await this.bridge.status();
      // A change reported while loading is newer than what was loaded.
      if (!this.reported) {
        this.set(status);
      }
    } catch (error) {
      console.error('Could not load the update status', error);
    }
  }

  /** Looks for a newer release now; resolves whether the main process could be asked. */
  check(): Promise<boolean> {
    return this.ask(this.bridge.check().then((status) => this.set(status)));
  }

  /** Downloads and restarts into the newer release, or opens its page. */
  update(): Promise<boolean> {
    return this.ask(this.bridge.update());
  }

  openReleaseNotes(): Promise<boolean> {
    return this.ask(this.bridge.openReleaseNotes());
  }

  private ask(request: Promise<unknown>): Promise<boolean> {
    return request.then(
      () => true,
      (error: unknown) => {
        console.error('The updater did not answer', error);
        return false;
      },
    );
  }

  private set(status: UpdateStatus): void {
    if (status !== this.status) {
      this.status = status;
      this.listeners.emit();
    }
  }
}

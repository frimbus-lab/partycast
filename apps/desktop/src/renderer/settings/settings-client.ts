// This device's settings as the renderer shows them: loaded from the main process, which
// stores them, and replaced by every change it reports, from this window or another.
// Views read them through `useSyncExternalStore`.

import type { DesktopApi } from '../../shared/api';
import { DEFAULT_SETTINGS, type Settings, type SettingsUpdate } from '../../shared/settings';
import { Listeners } from '../app/listeners';

export class SettingsClient {
  private settings: Settings = DEFAULT_SETTINGS;
  private readonly listeners = new Listeners();
  private following = false;
  private reported = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly bridge: DesktopApi['settings']) {}

  readonly get = (): Settings => this.settings;

  readonly subscribe = this.listeners.add;

  /** Loads the stored settings and follows every change; until then, the defaults. */
  async load(): Promise<void> {
    if (!this.following) {
      this.following = true;
      this.bridge.onChange((settings) => {
        this.reported = true;
        this.set(settings);
      });
    }
    const stored = await this.bridge.get();
    // A change reported while loading is newer than what was loaded.
    if (!this.reported) {
      this.set(stored);
    }
  }

  /** Resolves with the settings as stored; rejects if the main process refused the change. */
  change(update: SettingsUpdate): Promise<Settings> {
    return this.bridge.change(update).then((settings) => this.set(settings));
  }

  /**
   * A change computed from the settings as they are once every earlier queued change is
   * stored, so changes made in quick succession build on each other instead of racing.
   */
  changeFrom(update: (current: Settings) => SettingsUpdate): Promise<Settings> {
    const run = this.queue.then(() => this.change(update(this.settings)));
    this.queue = run.catch(() => undefined);
    return run;
  }

  importLegacy(preferences: unknown): Promise<Settings> {
    return this.bridge.importLegacy(preferences).then((settings) => this.set(settings));
  }

  /**
   * Takes settings the main process reported. A change comes back twice, as the answer to
   * `change` and in the broadcast to every window; equal settings change nothing, so
   * listeners hear each change once.
   */
  private set(settings: Settings): Settings {
    if (JSON.stringify(settings) !== JSON.stringify(this.settings)) {
      this.settings = settings;
      this.listeners.emit();
    }
    return this.settings;
  }
}

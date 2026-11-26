// The notification settings as the renderer shows them: loaded from the main process,
// which stores them, and replaced by what it answers after each change. Views read them
// through `useSyncExternalStore`.

import type { DesktopApi } from '../../shared/api';
import {
  emptySettings,
  type NotificationSettings,
  type SettingsChange,
} from '../../shared/notifications';
import { Listeners } from '../app/listeners';

export class NotificationSettingsClient {
  private settings: NotificationSettings = emptySettings;
  private readonly listeners = new Listeners();

  constructor(private readonly bridge: DesktopApi['notifications']) {}

  readonly get = (): NotificationSettings => this.settings;

  readonly subscribe = this.listeners.add;

  /** Loads the stored settings; until then, every channel uses the defaults. */
  load(): Promise<void> {
    return this.bridge.settings().then((settings) => this.set(settings));
  }

  update(change: SettingsChange): Promise<void> {
    return this.bridge.update(change).then((settings) => this.set(settings));
  }

  private set(settings: NotificationSettings): void {
    this.settings = settings;
    this.listeners.emit();
  }
}

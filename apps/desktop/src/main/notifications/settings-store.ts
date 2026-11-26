// The notification settings of this device, kept by the main process in
// `notification-settings.json`, a private file in the profile. Changes are stored one at
// a time, in order, like the server registry. A file this version cannot read is not
// trusted: notifications start from the defaults, and the next change replaces it.

import {
  applyChange,
  emptySettings,
  isNotificationSettings,
  type NotificationSettings,
  type SettingsChange,
} from '../../shared/notifications';

const VERSION = 1;

/** Where the settings are kept; the production adapter is a private file. */
export interface SettingsStorage {
  read(): Promise<string | undefined>;
  write(text: string): Promise<void>;
}

export class NotificationSettingsStore {
  private queue: Promise<void> = Promise.resolve();

  private constructor(
    private settings: NotificationSettings,
    private readonly storage: SettingsStorage,
  ) {}

  static async load(storage: SettingsStorage): Promise<NotificationSettingsStore> {
    const text = await storage.read();
    return new NotificationSettingsStore(parseSettings(text), storage);
  }

  get(): NotificationSettings {
    return this.settings;
  }

  /** Applies `change` once it is stored, and resolves with the settings then. */
  change(change: SettingsChange): Promise<NotificationSettings> {
    const run = this.queue.then(async () => {
      const next = applyChange(this.settings, change);
      await this.storage.write(serializeSettings(next));
      this.settings = next;
      return next;
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export function serializeSettings(settings: NotificationSettings): string {
  return `${JSON.stringify({ version: VERSION, ...settings }, null, 2)}\n`;
}

/** The stored settings, or the defaults when there are none or they cannot be read. */
export function parseSettings(text: string | undefined): NotificationSettings {
  if (text === undefined) {
    return emptySettings;
  }
  try {
    const value: unknown = JSON.parse(text);
    const { version, ...settings } = (value ?? {}) as { version?: unknown };
    if (version === VERSION && isNotificationSettings(settings)) {
      return settings;
    }
  } catch {
    // Reported below, like any other unreadable file.
  }
  console.warn('Unrecognized notification settings; using the defaults');
  return emptySettings;
}

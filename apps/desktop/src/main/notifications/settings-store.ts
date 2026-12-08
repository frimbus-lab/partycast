// The notification settings of this device, kept by the main process in
// `notification-settings.json`, a private file in the profile. Changes are stored one at
// a time, in order, like the server registry. A file this version cannot read is not
// trusted: notifications start from the defaults, and the next change replaces it.

import { z } from 'zod';

import {
  applyChange,
  emptySettings,
  isNotificationSettings,
  type NotificationSettings,
  type SettingsChange,
} from '../../shared/notifications';
import { type Document, type DocumentStorage, documentFormat, openDocument } from '../document';
import { Serial } from '../serial';

/** `notification-settings.json`: the settings beside the version, with the shared guard. */
export const notificationSettingsFile = documentFormat<NotificationSettings>({
  name: 'notification settings',
  version: 1,
  schema: z.custom<NotificationSettings>(isNotificationSettings),
  replaceDamaged: true,
});

export class NotificationSettingsStore {
  private readonly serial = new Serial();

  private constructor(
    private settings: NotificationSettings,
    private readonly document: Document<NotificationSettings>,
  ) {}

  /** The stored settings, or the defaults when there are none or they cannot be read. */
  static async load(storage: DocumentStorage): Promise<NotificationSettingsStore> {
    const document = await openDocument(storage, notificationSettingsFile);
    return new NotificationSettingsStore(document.stored ?? emptySettings, document);
  }

  get(): NotificationSettings {
    return this.settings;
  }

  /** Applies `change` once it is stored, and resolves with the settings then. */
  change(change: SettingsChange): Promise<NotificationSettings> {
    return this.serial.run(async () => {
      const next = applyChange(this.settings, change);
      await this.document.write(next);
      this.settings = next;
      return next;
    });
  }
}

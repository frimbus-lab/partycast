// Loads this device's notification settings and builds what the IPC handlers need.

import { join } from 'node:path';

import type { Locale } from '../../shared/locale';
import type { NotificationTarget } from '../../shared/notifications';
import type { IdleTimers } from '../idle';
import { readOptionalFile, writePrivateFile } from '../private-file';
import { NotificationCenter, type NotificationPorts } from './center';
import { type NotificationHandlers, notificationHandlers } from './handlers';
import { NotificationSettingsStore } from './settings-store';

export interface NotificationOptions {
  /** The profile directory; the settings are `notification-settings.json` in it. */
  readonly profile: string;
  readonly show: NotificationPorts['show'];
  readonly badge: (count: number) => void;
  readonly open: (target: NotificationTarget) => void;
  readonly serverName: (origin: string) => string | undefined;
  readonly locale: () => Locale;
  readonly timers: IdleTimers;
}

export async function openNotifications(
  options: NotificationOptions,
): Promise<{ readonly handlers: NotificationHandlers; readonly center: NotificationCenter }> {
  const file = join(options.profile, 'notification-settings.json');
  const store = await NotificationSettingsStore.load({
    read: () => readOptionalFile(file),
    write: (text) => writePrivateFile(file, text),
  });
  const center = new NotificationCenter({ ...options, now: () => Date.now() });
  const handlers = notificationHandlers({
    store,
    center,
    serverName: options.serverName,
    badge: options.badge,
    now: () => Date.now(),
  });
  return { handlers, center };
}

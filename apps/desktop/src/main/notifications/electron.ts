// System notifications and the badge, through Electron. Notifications are shown by the
// main process only; the renderer's web Notification permission stays denied (ADR 0008).
// Each one is kept referenced until it closes, so its click handler is not collected.

import { app, Notification } from 'electron';

import type { NotificationPorts, Shown } from './center';

export function systemNotifications(): Pick<NotificationPorts, 'show'> {
  const live = new Set<Notification>();
  return {
    show: (content, click): Shown | undefined => {
      if (!Notification.isSupported()) {
        return undefined;
      }
      const notification = new Notification({ title: content.title, body: content.body });
      live.add(notification);
      notification.on('click', click);
      notification.on('close', () => live.delete(notification));
      notification.show();
      return {
        close: () => {
          live.delete(notification);
          notification.close();
        },
      };
    },
  };
}

/**
 * The unread-mention count on the dock (macOS) or launcher (Linux, where the desktop
 * supports it); elsewhere, such as Windows, nothing shows and nothing fails.
 */
export function setBadge(count: number): void {
  app.setBadgeCount(count);
}

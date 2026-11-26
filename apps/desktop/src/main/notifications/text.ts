// The words of a system notification, in the app's language: one message, or a burst of
// them in one channel. Pure, so they are tested without Electron.

import type { Locale } from '../../shared/locale';
import type { ShownRequest } from './center';

export interface NotificationContent {
  readonly title: string;
  readonly body: string;
}

const words = {
  en: {
    burst: (count: number, author: string) => `${count} new messages. The latest, from ${author}:`,
  },
  'pt-BR': {
    burst: (count: number, author: string) =>
      `${count} mensagens novas. A mais recente, de ${author}:`,
  },
} satisfies Record<Locale, unknown>;

/** `count` is how many messages the notification stands for; `request` is the latest. */
export function notificationContent(
  locale: Locale,
  request: ShownRequest,
  count: number,
): NotificationContent {
  const title = `#${request.channel} · ${request.server}`;
  const body =
    count > 1
      ? `${words[locale].burst(count, request.author)} ${request.body}`
      : `${request.author}: ${request.body}`;
  return { title, body };
}

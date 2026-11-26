// The notification calls the renderer makes over IPC. The renderer is untrusted, so each
// argument is checked here: a notification must be for a joined server, whose name comes
// from the registry, with its text cleaned and bounded, and allowed by this device's
// settings for its channel, checked again here against the stored settings. The settings
// keep a bounded number of channels per server; the badge takes a plain count.
//
// Whether a message mentions the member cannot be checked here: the main process does
// not see messages. A renderer that claims every message is a mention gets at most what
// "all messages" would give, and the center's rate limit bounds that.

import { isOrigin } from '@partycast/identity';

import {
  allows,
  isNotificationRequest,
  isSettingsChange,
  type NotificationRequest,
  type NotificationSettings,
  resolve,
  type SettingsChange,
} from '../../shared/notifications';
import type { NotificationCenter, ShownRequest } from './center';
import { cleanText } from './clean';
import type { NotificationSettingsStore } from './settings-store';

/** The badge shows at most this many; more is still "many". */
export const MAX_BADGE = 99_999;
/** Channels with their own settings, per server, at most. */
export const MAX_CHANNEL_SETTINGS = 500;
/** Text shown in a notification, in characters, at most. */
export const MAX_SHOWN_NAME = 64;
export const MAX_SHOWN_BODY = 200;

export interface NotificationServices {
  readonly store: Pick<NotificationSettingsStore, 'get' | 'change'>;
  readonly center: Pick<NotificationCenter, 'notify'>;
  /** The joined server's name, from the registry; `undefined` unless it is joined. */
  readonly serverName: (origin: string) => string | undefined;
  /** Shows `count` on the dock or taskbar icon where the system supports it. */
  readonly badge: (count: number) => void;
  /** Milliseconds since the epoch, for mutes. */
  readonly now: () => number;
}

export interface NotificationHandlers {
  settings(): NotificationSettings;
  /** Rejects with a TypeError for a change that is not valid. */
  update(change: unknown): Promise<NotificationSettings>;
  /** Whether a notification was shown (or joined a burst). */
  show(request: unknown): boolean;
  /** Throws a TypeError for anything but a count. */
  setBadge(count: unknown): void;
}

export function notificationHandlers(services: NotificationServices): NotificationHandlers {
  const nameOf = (origin: string) => (isOrigin(origin) ? services.serverName(origin) : undefined);
  return {
    settings: () => services.store.get(),
    update: (change) =>
      isSettingsChange(change) &&
      nameOf(change.scope.origin) !== undefined &&
      fits(services, change)
        ? services.store.change(change)
        : Promise.reject(new TypeError('Invalid notification settings change')),
    show: (request) => {
      const server = isNotificationRequest(request) ? nameOf(request.origin) : undefined;
      if (server === undefined || !isNotificationRequest(request)) {
        return false;
      }
      const effective = resolve(services.store.get(), request, services.now());
      if (!allows(effective, request.mention)) {
        return false;
      }
      services.center.notify(cleaned(request, server));
      return true;
    },
    setBadge: (count) => {
      if (!Number.isSafeInteger(count) || (count as number) < 0) {
        throw new TypeError('The badge takes a count');
      }
      services.badge(Math.min(count as number, MAX_BADGE));
    },
  };
}

/** Whether `change` keeps the server within its number of channels with settings. */
function fits(services: NotificationServices, change: SettingsChange): boolean {
  const { origin, channelId } = change.scope;
  const channels = services.store.get().servers[origin]?.channels ?? {};
  return (
    channelId === undefined ||
    Object.hasOwn(channels, String(channelId)) ||
    Object.keys(channels).length < MAX_CHANNEL_SETTINGS
  );
}

/** The request's own fields only, with every text cleaned, and the registry's name. */
function cleaned(request: NotificationRequest, server: string): ShownRequest {
  const { origin, channelId, messageId, mention } = request;
  return {
    origin,
    channelId,
    messageId,
    mention,
    server: cleanText(server, MAX_SHOWN_NAME),
    channel: cleanText(request.channel, MAX_SHOWN_NAME),
    author: cleanText(request.author, MAX_SHOWN_NAME),
    body: cleanText(request.body, MAX_SHOWN_BODY),
  };
}

// The app's side of notifications: each new message from any server goes through the
// rules (`rules.ts`) and, if it should notify, to the main process, which shows it; a
// clicked notification opens its message; and the app icon's badge counts unread
// mentions.

import { useEffect } from 'react';

import { nextMuteEnd } from '../../shared/notifications';
import type { Services } from '../app/services';
import { isMessage, normalizeMessage } from '../chat/api';
import { isWindowActive } from '../chat/useMarkRead';
import type { TimerHandle } from '../connection/ports';
import type { Translate } from '../i18n/types';
import type { ServerConnection } from '../store/server-connection';
import { notificationRequest } from './request';
import { badgeCount, decide } from './rules';

export function useNotifications(services: Services, t: Translate): void {
  useEffect(() => {
    const { bridge, connections, navigation, notificationSettings } = services;
    notificationSettings.load().catch((error: unknown) => {
      console.error('Could not load the notification settings', error);
    });
    const stopFrames = connections.onFrame((connection, frame, { replayed }) => {
      if (frame.type === 'messageCreated' && isMessage(frame.message)) {
        arrived({ services, t, connection, replayed }, normalizeMessage(frame.message));
      }
    });
    const stopClicks = bridge.notifications.onOpen((target) => navigation.open(target));
    return () => {
      stopFrames();
      stopClicks();
    };
  }, [services, t]);
}

interface ArrivalSource {
  readonly services: Services;
  readonly t: Translate;
  readonly connection: ServerConnection;
  readonly replayed: boolean;
}

function arrived(
  { services, t, connection, replayed }: ArrivalSource,
  message: ReturnType<typeof normalizeMessage>,
): void {
  const { origin } = connection.server;
  const state = connection.getState();
  const decision = decide(message, {
    origin,
    me: state.me?.id,
    viewing: services.navigation.viewing(),
    focused: isWindowActive(),
    settings: services.notificationSettings.get(),
    now: services.clock.now(),
    replayed,
  });
  if (decision.notify) {
    const request = notificationRequest({ origin, state, t }, message, decision.mention);
    services.bridge.notifications.show(request).catch((error: unknown) => {
      console.error('Could not show a notification', error);
    });
  }
}

/**
 * Keeps the app icon's badge at the count of unread mentions, counted again whenever a
 * connection or the settings change, and when a mute ends.
 */
export function useBadge(services: Services): void {
  useEffect(() => {
    const { connections, notificationSettings } = services;
    const badge = badgeKeeper(services);
    badge.update();
    const stopConnections = connections.subscribe(badge.update);
    const stopSettings = notificationSettings.subscribe(badge.update);
    return () => {
      stopConnections();
      stopSettings();
      badge.stop();
    };
  }, [services]);
}

/** Counts and sets the badge, and wakes up when the next mute ends to count again. */
function badgeKeeper({ bridge, connections, notificationSettings, clock }: Services) {
  let shown: number | undefined;
  let timer: TimerHandle | undefined;
  const update = () => {
    const now = clock.now();
    const servers = connections.list().map((connection) => ({
      origin: connection.server.origin,
      state: connection.getState(),
    }));
    const count = badgeCount(servers, notificationSettings.get(), now);
    if (count !== shown) {
      shown = count;
      bridge.notifications.setBadge(count).catch((error: unknown) => {
        console.error('Could not set the badge', error);
      });
    }
    wakeAt(nextMuteEnd(notificationSettings.get(), now), now);
  };
  const wakeAt = (at: number | undefined, now: number) => {
    if (timer !== undefined) {
      clock.clearTimeout(timer);
    }
    timer = at === undefined ? undefined : clock.setTimeout(update, at - now);
  };
  return { update, stop: () => wakeAt(undefined, 0) };
}

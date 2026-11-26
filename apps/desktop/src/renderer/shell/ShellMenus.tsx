// The channel and server menus: notification levels and mutes for this device, and, for
// a channel, marking it read. A channel's menu opens with a right click, the Menu key or
// Shift+F10 on it; the server's from a button beside its name.

import type { Channel } from '@partycast/protocol';
import { useState, useSyncExternalStore } from 'react';

import { useServices } from '../app/services';
import { markRead } from '../chat/api';
import { useI18n } from '../i18n/context';
import { type EntryContext, notificationEntries } from '../notifications/menu-entries';
import type { ServerConnection } from '../store/server-connection';
import { BellIcon } from '../ui/icons';
import { Menu, type MenuEntry, type MenuPlacement, placementBelow } from '../ui/Menu';

/** The settings the menus show and change, with the time now. */
export function useEntryContext(): EntryContext {
  const { t, locale } = useI18n();
  const { notificationSettings, clock } = useServices();
  const settings = useSyncExternalStore(notificationSettings.subscribe, notificationSettings.get);
  const time = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
  return {
    t,
    settings,
    now: clock.now(),
    formatTime: (ms) => time.format(ms),
    change: (change) => {
      notificationSettings.update(change).catch((error: unknown) => {
        console.error('Could not change the notification settings', error);
      });
    },
  };
}

interface OpenChannelMenu {
  readonly channel: Channel;
  readonly at: MenuPlacement;
  readonly opener: HTMLElement | null;
}

/** A channel's menu: open it at a place, and render it while open. */
export function useChannelMenu(connection: ServerConnection) {
  const { t } = useI18n();
  const context = useEntryContext();
  const [open, setOpen] = useState<OpenChannelMenu>();
  const close = (restore: boolean) => {
    setOpen(undefined);
    if (restore) {
      open?.opener?.focus();
    }
  };
  const element = open ? (
    <Menu
      options={{
        label: t('notifications.channelMenu', { name: open.channel.name }),
        entries: channelEntries(context, connection, open.channel),
        at: open.at,
        close,
      }}
    />
  ) : null;
  return { open: setOpen, element };
}

function channelEntries(
  context: EntryContext,
  connection: ServerConnection,
  channel: Channel,
): MenuEntry[] {
  const scope = { origin: connection.server.origin, channelId: channel.id };
  const newest = channel.lastMessageId;
  const read: MenuEntry[] =
    newest === undefined
      ? []
      : [
          {
            kind: 'item',
            key: 'read',
            label: context.t('notifications.markRead'),
            select: () => {
              markRead(connection.rest, channel.id, newest).catch((error: unknown) => {
                console.error('Could not mark the channel read', error);
              });
            },
          },
          { kind: 'separator', key: 'read-separator' },
        ];
  return [...read, ...notificationEntries(context, scope)];
}

/** The server's menu, from a bell beside its name. */
export function ServerMenuButton({ connection }: { connection: ServerConnection }) {
  const { t } = useI18n();
  const menu = useServerMenu(connection);
  const label = t('notifications.serverMenu');
  return (
    <>
      <button
        type="button"
        className="icon-button icon-button--small"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={menu.element !== null}
        onClick={(event) => menu.toggle(event.currentTarget)}
      >
        <BellIcon />
      </button>
      {menu.element}
    </>
  );
}

function useServerMenu(connection: ServerConnection) {
  const { t } = useI18n();
  const context = useEntryContext();
  const [open, setOpen] = useState<{ at: MenuPlacement; opener: HTMLElement }>();
  const close = (restore: boolean) => {
    setOpen(undefined);
    if (restore) {
      open?.opener.focus();
    }
  };
  const options = open && {
    label: t('notifications.serverMenu'),
    entries: notificationEntries(context, { origin: connection.server.origin }),
    at: open.at,
    close,
  };
  return {
    toggle: (opener: HTMLElement) =>
      setOpen(open ? undefined : { at: placementBelow(opener), opener }),
    element: options ? <Menu options={options} /> : null,
  };
}

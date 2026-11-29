// The channel and server menus: notification levels and mutes for this device, for a
// channel, marking it read, and the administration its member's role allows. A channel's
// menu opens with a right click, the Menu key or Shift+F10 on it; the server's from a
// button beside its name.

import type { Channel } from '@partycast/protocol';
import { CheckCheck } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';

import {
  type Administration,
  channelAdminEntries,
  profileEntries,
  serverAdminEntries,
} from '../admin/menu-entries';
import { useServices } from '../app/services';
import { markRead } from '../chat/api';
import { useI18n } from '../i18n/context';
import { type EntryContext, notificationEntries } from '../notifications/menu-entries';
import type { ServerConnection } from '../store/server-connection';
import { ChevronDownIcon } from '../ui/icons';
import { Menu, type MenuEntry, type MenuPlacement, placementBelow } from '../ui/Menu';
import { Tooltip } from '../ui/Tooltip';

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
export function useChannelMenu(connection: ServerConnection, admin: Administration) {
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
        entries: [
          ...channelEntries(context, connection, open.channel),
          ...channelAdminEntries(t, admin, open.channel),
        ],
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
            icon: CheckCheck,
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

export interface ServerMenuProps {
  readonly connection: ServerConnection;
  readonly admin: Administration;
}

/** The server's menu, from a button beside its name. */
export function ServerMenuButton({ connection, admin }: ServerMenuProps) {
  const { t } = useI18n();
  const menu = useServerMenu(connection, admin);
  const label = t('notifications.serverMenu');
  return (
    <>
      <Tooltip content={label} side="bottom">
        <button
          type="button"
          className="icon-button icon-button--small"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={menu.element !== null}
          onClick={(event) => menu.toggle(event.currentTarget)}
        >
          <ChevronDownIcon />
        </button>
      </Tooltip>
      {menu.element}
    </>
  );
}

function useServerMenu(connection: ServerConnection, admin: Administration) {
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
    entries: [
      ...profileEntries(t, admin),
      ...serverAdminEntries(t, admin),
      ...notificationEntries(context, { origin: connection.server.origin }),
    ],
    at: open.at,
    close,
  };
  return {
    toggle: (opener: HTMLElement) =>
      setOpen(open ? undefined : { at: placementBelow(opener), opener }),
    element: options ? <Menu options={options} /> : null,
  };
}

// Notifications: each joined server's level on this device, and its mute, which can be
// lifted here. The same settings as the server's menu (ShellMenus.tsx); a channel's own
// level stays in that channel's menu.

import { useSyncExternalStore } from 'react';

import { isNotifyLevel, MUTE_FOREVER, NOTIFY_LEVELS, resolve } from '../../shared/notifications';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { EntryContext } from '../notifications/menu-entries';
import { useEntryContext } from '../shell/ShellMenus';
import type { ServerConnection } from '../store/server-connection';
import { Select } from '../ui/controls';

export function NotificationsSection() {
  const { t } = useI18n();
  const { connections } = useServices();
  useSyncExternalStore(connections.subscribe, () => connections.list().length);
  const context = useEntryContext();
  const servers = connections.list();
  return (
    <>
      <p className="user-settings__lede">{t('settings.notifications.lede')}</p>
      {servers.length === 0 ? (
        <p className="note">{t('settings.notifications.none')}</p>
      ) : (
        <ul className="notification-settings" data-setting="serverNotifications">
          {servers.map((connection) => (
            <ServerNotifications
              key={connection.server.origin}
              server={connection.server}
              context={context}
            />
          ))}
        </ul>
      )}
    </>
  );
}

interface ServerNotificationsProps {
  readonly server: ServerConnection['server'];
  readonly context: EntryContext;
}

function ServerNotifications({ server, context }: ServerNotificationsProps) {
  const { t } = context;
  const scope = { origin: server.origin };
  const effective = resolve(context.settings, scope, context.now);
  const own = context.settings.servers[server.origin]?.muteUntil;
  const muted = own !== undefined && own > context.now ? own : undefined;
  return (
    <li className="notification-settings__server">
      <span className="notification-settings__name">{server.name}</span>
      <Select
        className="notification-settings__level"
        aria-label={t('settings.notifications.level', { server: server.name })}
        value={effective.level}
        onChange={({ target }) =>
          isNotifyLevel(target.value) && context.change({ scope, level: target.value })
        }
      >
        {NOTIFY_LEVELS.map((level) => (
          <option key={level} value={level}>
            {t(`notifications.level.${level}`)}
          </option>
        ))}
      </Select>
      {muted === undefined ? null : (
        <Muted until={muted} context={context} origin={server.origin} />
      )}
    </li>
  );
}

function Muted({
  until,
  context,
  origin,
}: {
  until: number;
  context: EntryContext;
  origin: string;
}) {
  const { t, formatTime, change } = context;
  const label =
    until === MUTE_FOREVER
      ? t('notifications.mutedForever')
      : t('notifications.mutedUntil', { time: formatTime(until) });
  return (
    <span className="notification-settings__muted">
      {label}
      <button
        type="button"
        className="button button--small button--quiet"
        onClick={() => change({ scope: { origin }, muteUntil: null })}
      >
        {t('notifications.unmute')}
      </button>
    </span>
  );
}

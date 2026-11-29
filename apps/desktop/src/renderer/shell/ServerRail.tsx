// The joined servers, top to bottom, and the way to add another.

import type { ServerSummary } from '../../shared/servers';
import '../network/network.css';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { useConnectionView } from '../network/useConnectionView';
import type { ServerConnection } from '../store/server-connection';
import { PlusIcon } from '../ui/icons';
import { Tooltip } from '../ui/Tooltip';
import { ServerIcon, useServerIcon } from './ServerIcon';

export interface ServerRailEvents {
  open(origin: string): void;
  add(): void;
}

export interface ServerRailProps {
  readonly servers: readonly ServerSummary[];
  /** The origin shown in the main area, if a server is shown. */
  readonly selected: string | undefined;
  readonly on: ServerRailEvents;
}

export function ServerRail({ servers, selected, on }: ServerRailProps) {
  const { t } = useI18n();
  return (
    <nav className="rail" aria-label={t('shell.servers')}>
      <ul className="rail__list">
        {servers.map((server) => (
          <li key={server.origin}>
            <ServerToken server={server} current={server.origin === selected} open={on.open} />
          </li>
        ))}
        <li>
          <Tooltip content={t('shell.addServer')} side="right">
            <button
              type="button"
              className="rail__token rail__token--add"
              aria-label={t('shell.addServer')}
              onClick={on.add}
            >
              <PlusIcon size="lg" />
            </button>
          </Tooltip>
        </li>
      </ul>
    </nav>
  );
}

interface ServerTokenProps {
  readonly server: ServerSummary;
  readonly current: boolean;
  readonly open: (origin: string) => void;
  /** The server's icon, once its profile has loaded. */
  readonly icon?: string | undefined;
}

function ServerToken(props: ServerTokenProps) {
  const connection = useServices().connections.get(props.server.origin);
  const icon = useServerIcon(connection);
  return connection ? (
    <WatchedToken token={{ ...props, icon }} connection={connection} />
  ) : (
    <Token token={props} down={false} />
  );
}

/** A token that dims, with a tooltip, while its server is down and another one is shown. */
function WatchedToken({
  token,
  connection,
}: {
  token: ServerTokenProps;
  connection: ServerConnection;
}) {
  const { display } = useConnectionView(connection);
  const trouble = display === 'reconnecting' || display === 'offline' || display === 'failed';
  return <Token token={token} down={trouble && !token.current} />;
}

function Token({
  token: { server, current, open, icon },
  down,
}: {
  token: ServerTokenProps;
  down: boolean;
}) {
  const { t } = useI18n();
  const label = down ? t('connection.rail.down', { name: server.name }) : server.name;
  return (
    <Tooltip content={label} side="right">
      <button
        type="button"
        className={down ? 'rail__token rail__token--down' : 'rail__token'}
        aria-label={label}
        aria-current={current ? 'page' : undefined}
        onClick={() => open(server.origin)}
      >
        <ServerIcon origin={server.origin} name={server.name} icon={icon} className="rail__icon" />
      </button>
    </Tooltip>
  );
}

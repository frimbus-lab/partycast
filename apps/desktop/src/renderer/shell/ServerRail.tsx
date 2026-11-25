// The joined servers, top to bottom, and the way to add another.

import type { ServerSummary } from '../../shared/servers';
import { useI18n } from '../i18n/context';
import { initials } from './initials';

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
          <button
            type="button"
            className="rail__token rail__token--add"
            aria-label={t('shell.addServer')}
            title={t('shell.addServer')}
            onClick={on.add}
          >
            <span aria-hidden="true">+</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

interface ServerTokenProps {
  readonly server: ServerSummary;
  readonly current: boolean;
  readonly open: (origin: string) => void;
}

function ServerToken({ server, current, open }: ServerTokenProps) {
  return (
    <button
      type="button"
      className="rail__token"
      aria-label={server.name}
      title={server.name}
      aria-current={current ? 'page' : undefined}
      onClick={() => open(server.origin)}
    >
      <span aria-hidden="true">{initials(server.name)}</span>
    </button>
  );
}

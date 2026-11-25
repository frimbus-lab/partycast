// The connection to the shown server, announced politely when it changes.

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { ServerState } from '../store/server-state';

export type DisplayStatus = 'connecting' | 'connected' | 'reconnecting' | 'failed';

/** Connected only once the snapshot has loaded; a stopped connection reads as failed. */
export function displayStatus(state: Pick<ServerState, 'status' | 'synced'>): DisplayStatus {
  switch (state.status.state) {
    case 'connected':
      return state.synced ? 'connected' : 'connecting';
    case 'reconnecting':
      return 'reconnecting';
    case 'connecting':
      return 'connecting';
    default:
      return 'failed';
  }
}

export function StatusBadge({ state, retry }: { state: ServerState; retry: () => void }) {
  const { t } = useI18n();
  const status = displayStatus(state);
  const failure = state.status.state === 'failed' ? state.status.failure : undefined;
  return (
    <div className={`status status--${status}`}>
      <p className="status__line" role="status">
        <span className="status__light" aria-hidden="true" />
        {t(`status.${status}`)}
      </p>
      {failure ? <p className="status__detail">{failureMessage(t, failure)}</p> : null}
      {status === 'failed' || status === 'reconnecting' ? (
        <button type="button" className="button button--small" onClick={retry}>
          {t('status.retry')}
        </button>
      ) : null}
    </div>
  );
}

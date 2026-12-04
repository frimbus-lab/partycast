// How far a pairing has come, on either device: one sentence, announced, and once the
// servers are known, where the new device stands on each. The new device may try again
// a server that refused it as `keyInUse`, once the person left that other membership.

import type { LinkingState, LinkServerProgress } from '../../shared/device-linking';
import { useI18n } from '../i18n/context';
import { phaseText, serverText } from './linking-text';

export interface LinkProgressProps {
  readonly state: LinkingState;
  /** Offered on the new device: tries a `keyInUse` server again. */
  readonly retry?: (origin: string) => void;
}

export function LinkProgress({ state, retry }: LinkProgressProps) {
  const { t } = useI18n();
  const ended = state.phase === 'ended';
  return (
    <>
      <p className={ended ? 'note note--error' : 'note'} role="status">
        {phaseText(t, state)}
      </p>
      {state.servers.length > 0 ? (
        <ul className="link-servers" aria-label={t('linking.serversLabel')}>
          {state.servers.map((server) => (
            <ServerLine key={server.origin} server={server} retry={retry} />
          ))}
        </ul>
      ) : null}
    </>
  );
}

function ServerLine({
  server,
  retry,
}: {
  server: LinkServerProgress;
  retry?: LinkProgressProps['retry'];
}) {
  const { t } = useI18n();
  const retryable = retry && server.status === 'keyInUse';
  return (
    <li className="link-servers__item">
      <span className="link-servers__name">{server.name}</span>
      <span className="link-servers__status">{serverText(t, server)}</span>
      {retryable ? (
        <>
          <span className="field-hint">{t('linkGuest.keyInUse', { server: server.name })}</span>
          <button
            type="button"
            className="button button--small"
            onClick={() => retry(server.origin)}
          >
            {t('linkGuest.retry')}
          </button>
        </>
      ) : null}
    </li>
  );
}

// A slim notice over the top of the messages while a connection is in trouble: what is
// happening, when the next attempt starts, and a way to act when acting helps (never
// while offline, where only the network coming back can help). It floats over the list,
// so appearing and going never moves what the reader is looking at. It is a polite live
// region, never an alert: connectivity is news, not an emergency. The countdown is hidden
// from it, so a screen reader hears each change of state once, not every second.

import './network.css';

import type { Notice } from '../connection/notice';
import { stopKind } from '../connection/problem';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import { useServerExit } from '../shell/useServerExit';
import type { ServerConnection } from '../store/server-connection';
import { useConnectionView, useNow } from './useConnectionView';

export function ConnectionBanner({ connection }: { connection: ServerConnection }) {
  const { notice } = useConnectionView(connection);
  return (
    <div className="connection-banner-region" aria-live="polite">
      {notice.kind === 'none' ? null : <BannerBody notice={notice} connection={connection} />}
    </div>
  );
}

interface BodyProps {
  readonly notice: Exclude<Notice, { kind: 'none' }>;
  readonly connection: ServerConnection;
}

function BannerBody({ notice, connection }: BodyProps) {
  const { t } = useI18n();
  const name = connection.server.name;
  const retry = () => connection.retry();
  if (notice.kind === 'reconnected') {
    return (
      <p className="connection-banner connection-banner--good">
        {t('connection.banner.reconnected')}
      </p>
    );
  }
  if (notice.kind === 'trouble') {
    return <TroubleBody notice={notice} name={name} retry={retry} />;
  }
  const kind = stopKind(notice.failure);
  if (kind === 'removed') {
    return (
      <RemovedBody text={failureMessage(t, notice.failure)} origin={connection.server.origin} />
    );
  }
  return (
    <div className="connection-banner connection-banner--stopped">
      <p className="connection-banner__text">{stoppedText(t, notice.failure, name)}</p>
      {kind === 'incompatible' ? null : (
        <button type="button" className="button button--small" onClick={retry}>
          {t(kind === 'session' ? 'connection.banner.signIn' : 'connection.banner.reconnect')}
        </button>
      )}
    </div>
  );
}

/** No longer a member (chat.md §9): reconnecting cannot help, but forgetting the server can. */
function RemovedBody({ text, origin }: { text: string; origin: string }) {
  const { t } = useI18n();
  const forget = useServerExit(origin, 'forget');
  return (
    <div className="connection-banner connection-banner--stopped">
      <p className="connection-banner__text">
        {text} {forget.notice}
      </p>
      <button
        type="button"
        className="button button--small"
        disabled={forget.pending}
        onClick={forget.run}
      >
        {t('shell.forget')}
      </button>
    </div>
  );
}

function stoppedText(
  t: Translate,
  failure: Extract<Notice, { kind: 'stopped' }>['failure'],
  name: string,
) {
  if (failure.reason === 'incompatible') {
    const key = failure.update === 'app' ? 'incompatibleApp' : 'incompatibleServer';
    return t(`connection.banner.${key}`, { name });
  }
  return stopKind(failure) === 'session'
    ? t('connection.banner.session', { name })
    : failureMessage(t, failure);
}

interface TroubleProps {
  readonly notice: Extract<Notice, { kind: 'trouble' }>;
  readonly name: string;
  readonly retry: () => void;
}

function TroubleBody({ notice, name, retry }: TroubleProps) {
  const { t } = useI18n();
  const offline = notice.problem === 'offline';
  const now = useNow(notice.retryAt !== undefined);
  const wait = notice.retryAt === undefined ? 0 : Math.max(0, notice.retryAt - now);
  const lead =
    notice.problem === 'lost' && notice.first
      ? t('connection.banner.connecting', { name })
      : t(`connection.banner.${notice.problem}`, { name });
  return (
    <div className="connection-banner">
      <p className="connection-banner__text">
        {lead}{' '}
        {offline ? null : (
          // Ticks every second: kept out of what the live region announces.
          <span className="connection-banner__retry" aria-hidden="true">
            {notice.retryAt === undefined
              ? t('connection.banner.retrying')
              : t('connection.banner.retryIn', { count: Math.ceil(wait / 1000) })}
          </span>
        )}
      </p>
      {offline ? null : (
        <button type="button" className="button button--small" onClick={retry}>
          {t('connection.banner.retryNow')}
        </button>
      )}
    </div>
  );
}

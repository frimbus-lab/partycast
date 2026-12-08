// The server at a joined address presents a different key from the one this device
// pinned. Everything the new server says is unverified, so the panel is headed with the
// name the user joined, the safe choice comes first, and forgetting (which the main
// process confirms natively) is secondary.

import { useEffect, useRef } from 'react';

import type { InvitationPreview } from '../../shared/servers';
import { useServices } from '../app/services';
import { settle } from '../app/settle';
import { useRequest } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Button } from '../ui/buttons';
import { ErrorNote } from '../ui/fields';

export interface Conflict {
  readonly preview: InvitationPreview;
  /** The community's name when this device joined it: the one the user trusts. */
  readonly pinnedName: string;
}

export interface ConflictEvents {
  /** Keep the joined server: show it. */
  keep(origin: string): void;
  /** The server was forgotten after the native confirmation. */
  forgotten(): void;
}

export function ConflictPanel({ conflict, on }: { conflict: Conflict; on: ConflictEvents }) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="conflict" aria-labelledby="conflict-name" aria-describedby="conflict-title">
      <p className="eyebrow eyebrow--warning">{t('conflict.eyebrow')}</p>
      <h1 id="conflict-name" ref={heading} className="conflict__name" tabIndex={-1}>
        {conflict.pinnedName}
      </h1>
      <p id="conflict-title" className="conflict__title" role="alert">
        {t('conflict.title')}
      </p>
      <p>{t('conflict.body')}</p>
      <ConflictDetails preview={conflict.preview} />
      <p className="conflict__advice">{t('conflict.advice')}</p>
      <ConflictActions conflict={conflict} on={on} />
    </section>
  );
}

function ConflictDetails({ preview }: { preview: InvitationPreview }) {
  const { t } = useI18n();
  return (
    <dl className="conflict__prints">
      <div>
        <dt>{t('join.server')}</dt>
        <dd className="origin">{preview.origin}</dd>
      </div>
      <div>
        <dt>{t('conflict.pinned')}</dt>
        <dd className="code">{preview.pinnedFingerprint}</dd>
      </div>
      <div>
        <dt>{t('conflict.presented')}</dt>
        <dd className="code">{preview.fingerprint}</dd>
      </div>
      <div>
        <dt>{t('conflict.presentedName')}</dt>
        <dd>{preview.name}</dd>
      </div>
    </dl>
  );
}

function ConflictActions({ conflict, on }: { conflict: Conflict; on: ConflictEvents }) {
  const { t } = useI18n();
  const { busy, failure, forget } = useForget(conflict.preview.origin, on.forgotten);
  const cancelled = failure?.reason === 'cancelled';
  return (
    <>
      <div className="button-row">
        <Button variant="primary" onClick={() => on.keep(conflict.preview.origin)}>
          {t('conflict.keep', { name: conflict.pinnedName })}
        </Button>
        <Button variant="danger" onClick={forget} disabled={busy}>
          {t('conflict.forget')}
        </Button>
      </div>
      {cancelled ? (
        <p className="note" role="status">
          {t('conflict.forgetCancelled')}
        </p>
      ) : null}
      {failure && !cancelled ? <ErrorNote>{failureMessage(t, failure)}</ErrorNote> : null}
    </>
  );
}

/** Forgets the server through the main process, which asks the user natively. */
function useForget(origin: string, forgotten: () => void) {
  const { bridge } = useServices();
  const request = useRequest();
  const forget = () =>
    request.run(() => settle(bridge.servers.forget(origin), 'forget the server'), forgotten);
  return { busy: request.pending, failure: request.failure, forget };
}

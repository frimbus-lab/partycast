// The server at a joined address presents a different key from the one this device
// pinned. Everything the new server says is unverified, so the panel is headed with the
// name the user joined, the safe choice comes first, and forgetting (which the main
// process confirms natively) is secondary.

import { useEffect, useRef, useState } from 'react';

import type { InvitationPreview } from '../../shared/servers';
import { useServices } from '../app/services';
import { settle } from '../app/settle';
import { useI18n } from '../i18n/context';
import { type Failure, failureMessage } from '../i18n/failures';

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

type Note = { readonly cancelled: true } | { readonly failure: Failure } | undefined;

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
  const { busy, note, forget } = useForget(conflict.preview.origin, on.forgotten);
  return (
    <>
      <div className="button-row">
        <button
          type="button"
          className="button button--primary"
          onClick={() => on.keep(conflict.preview.origin)}
        >
          {t('conflict.keep', { name: conflict.pinnedName })}
        </button>
        <button type="button" className="button button--danger" onClick={forget} disabled={busy}>
          {t('conflict.forget')}
        </button>
      </div>
      {note && 'cancelled' in note ? (
        <p className="note" role="status">
          {t('conflict.forgetCancelled')}
        </p>
      ) : null}
      {note && 'failure' in note ? (
        <p className="note note--error" role="alert">
          {failureMessage(t, note.failure)}
        </p>
      ) : null}
    </>
  );
}

/** Forgets the server through the main process, which asks the user natively. */
function useForget(origin: string, forgotten: () => void) {
  const { bridge } = useServices();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>();
  const forget = async () => {
    setBusy(true);
    setNote(undefined);
    const result = await settle(bridge.servers.forget(origin), 'forget the server');
    setBusy(false);
    if (result.ok) {
      forgotten();
    } else {
      setNote(result.reason === 'cancelled' ? { cancelled: true } : { failure: result });
    }
  };
  return { busy, note, forget };
}

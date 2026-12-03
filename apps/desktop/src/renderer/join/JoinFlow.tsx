// From an invitation link to a joined server: check the link, then ask for a nickname,
// or explain why the server cannot be joined as it is.

import { useEffect } from 'react';

import type {
  InvitationPreview,
  ServerFailure,
  ServerSession,
  ServerSummary,
} from '../../shared/servers';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { JoinChoices } from '../profile/custom';
import { ConflictPanel } from './ConflictPanel';
import { JoinForm } from './JoinForm';
import { hasPinConflict, useInvitation } from './useInvitation';

export interface JoinFlowEvents {
  /** Joined, with what the person chose for the server's profile. */
  joined(session: ServerSession, choices: JoinChoices): void;
  /** The device is already a member: show the server. */
  open(origin: string): void;
  leave(): void;
  /** Paste a different link. */
  addServer(): void;
  /** A server was forgotten; the list changed. */
  forgotten(): Promise<void>;
}

export interface JoinFlowProps {
  readonly link: string;
  /** The servers this device has joined, to name a server whose key changed. */
  readonly known: readonly ServerSummary[];
  readonly on: JoinFlowEvents;
}

export function JoinFlow({ link, known, on }: JoinFlowProps) {
  const { t } = useI18n();
  const { pendingWork } = useServices();
  // An invitation being joined is work a restart to update would lose.
  useEffect(() => pendingWork.hold(), [pendingWork]);
  const { state, recheck } = useInvitation(link);
  return (
    <div className="stage">
      <div className="stage__content">
        {state.phase === 'checking' ? (
          <p className="note" role="status">
            {t('join.checking')}
          </p>
        ) : null}
        {state.phase === 'failed' ? (
          <InvitationFailure failure={state.failure} retry={recheck} on={on} />
        ) : null}
        {state.phase === 'ready' ? (
          <Preview preview={state.preview} context={{ link, known, recheck }} on={on} />
        ) : null}
        <button type="button" className="button button--quiet" onClick={on.leave}>
          {t('join.notNow')}
        </button>
      </div>
    </div>
  );
}

interface PreviewContext {
  readonly link: string;
  readonly known: readonly ServerSummary[];
  /** Inspects the link again, e.g. after the server was forgotten. */
  readonly recheck: () => void;
}

interface PreviewProps {
  readonly preview: InvitationPreview;
  readonly context: PreviewContext;
  readonly on: JoinFlowEvents;
}

function Preview({ preview, context, on }: PreviewProps) {
  if (preview.joined) {
    return <OpenJoined preview={preview} open={on.open} />;
  }
  if (hasPinConflict(preview)) {
    const pinned = context.known.find((server) => server.origin === preview.origin);
    const conflict = { preview, pinnedName: pinned?.name ?? preview.origin };
    const events = { keep: on.open, forgotten: () => on.forgotten().then(context.recheck) };
    return <ConflictPanel conflict={conflict} on={events} />;
  }
  const events = { joined: on.joined, conflict: context.recheck };
  return <JoinForm way={{ kind: 'invitation', link: context.link }} face={preview} on={events} />;
}

/** A member opening an invitation again goes straight to the server. */
function OpenJoined({
  preview,
  open,
}: {
  preview: InvitationPreview;
  open: (origin: string) => void;
}) {
  const { t } = useI18n();
  useEffect(() => open(preview.origin), [open, preview.origin]);
  return (
    <p className="note" role="status">
      {t('join.opening', { community: preview.name })}
    </p>
  );
}

function InvitationFailure({
  failure,
  retry,
  on,
}: {
  failure: ServerFailure;
  retry: () => void;
  on: JoinFlowEvents;
}) {
  const { t } = useI18n();
  return (
    <section className="failure-panel" aria-labelledby="invitation-failure">
      <h1 id="invitation-failure" className="failure-panel__title" tabIndex={-1}>
        {t('join.failedTitle')}
      </h1>
      <p role="alert">{failureMessage(t, failure)}</p>
      <div className="button-row">
        {failure.reason === 'invalid_link' ? null : (
          <button type="button" className="button button--primary" onClick={retry}>
            {t('join.retry')}
          </button>
        )}
        <button type="button" className="button" onClick={on.addServer}>
          {t('join.tryAnother')}
        </button>
      </div>
    </section>
  );
}

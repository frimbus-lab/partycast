// The ends of a recovery: the member recovered, named now that the server said who; or why
// the link or this device cannot be used, with what the person can do next.

import { useEffect, useRef } from 'react';

import type { Recovered, RecoveryPreview } from '../../shared/recovery';
import type { ServerSession } from '../../shared/servers';
import { useServices } from '../app/services';
import { settle } from '../app/settle';
import { useI18n } from '../i18n/context';
import type { JoinChoices } from '../profile/custom';
import type { Refusal } from './recover-text';

/** The nickname is the member's own on this server, never replaced by a default. */
const RECOVERED: JoinChoices = { typedNickname: true, makeDefault: false };

export interface RecoveredProps {
  readonly recovered: Recovered;
  open(session: ServerSession, choices: JoinChoices): void;
}

export function RecoveredPanel({ recovered: { session, already }, open }: RecoveredProps) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const words = { nickname: session.member.nickname, community: session.server.name };
  return (
    <section className="recovered" aria-labelledby="recovered-title">
      <h1 id="recovered-title" ref={heading} className="recovered__title" tabIndex={-1}>
        {already ? t('recover.alreadyTitle') : t('recover.doneTitle', words)}
      </h1>
      <p role="status">
        {already ? t('recover.alreadyBody', words) : t('recover.doneBody', words)}
      </p>
      <div className="button-row">
        <button
          type="button"
          className="button button--primary"
          onClick={() => open(session, RECOVERED)}
        >
          {t('recover.open', { community: session.server.name })}
        </button>
      </div>
    </section>
  );
}

export interface RefusedProps {
  readonly refusal: Refusal;
  /** The community, when the link got that far: to leave another membership there. */
  readonly preview?: RecoveryPreview;
  readonly on: { retry(): void; another(): void; left?: () => Promise<void> };
}

export function RefusedPanel({ refusal, preview, on }: RefusedProps) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="failure-panel" aria-labelledby="recovery-failure">
      <h1 id="recovery-failure" ref={heading} className="failure-panel__title" tabIndex={-1}>
        {t('recover.failedTitle')}
      </h1>
      <p role="alert">{refusal.text}</p>
      <div className="button-row">
        {refusal.leave && preview && on.left ? (
          <LeaveButton preview={preview} left={on.left} />
        ) : null}
        {refusal.retry ? (
          <button type="button" className="button button--primary" onClick={on.retry}>
            {t('join.retry')}
          </button>
        ) : null}
        <button type="button" className="button" onClick={on.another}>
          {t('join.tryAnother')}
        </button>
      </div>
    </section>
  );
}

/** Leaves this device's other membership there, after the main process asks (ADR 0029). */
function LeaveButton({ preview, left }: { preview: RecoveryPreview; left(): Promise<void> }) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const leave = async () => {
    const result = await settle(bridge.servers.leave(preview.origin), 'leave the server');
    if (result.ok) {
      await left();
    }
  };
  return (
    <button type="button" className="button button--danger" onClick={() => void leave()}>
      {t('recover.leave', { community: preview.name })}
    </button>
  );
}

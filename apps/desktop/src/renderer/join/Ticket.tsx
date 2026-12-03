// The invitation as an admission ticket: the community's name on the face, and on the
// stub the server's address and fingerprint, the two things the user is trusting.

import type { ReactNode } from 'react';

import { useI18n } from '../i18n/context';

export interface TicketFace {
  readonly name: string;
  readonly origin: string;
  readonly fingerprint: string;
}

export interface TicketProps {
  readonly face: TicketFace;
  /** What the ticket is for, above the name: an invitation unless given. */
  readonly eyebrow?: string | undefined;
  readonly children?: ReactNode;
}

export function Ticket({ face, eyebrow, children }: TicketProps) {
  const { t } = useI18n();
  return (
    <section className="ticket" aria-labelledby="ticket-name">
      <div className="ticket__face">
        <p className="eyebrow">{eyebrow ?? t('join.eyebrow')}</p>
        <h1 id="ticket-name" className="ticket__name" tabIndex={-1}>
          {face.name}
        </h1>
        <dl className="ticket__stub">
          <div>
            <dt>{t('join.server')}</dt>
            <dd className="ticket__value origin">{face.origin}</dd>
          </div>
          <div>
            <dt>{t('join.fingerprint')}</dt>
            <dd className="ticket__value code">{face.fingerprint}</dd>
          </div>
        </dl>
      </div>
      {children ? <div className="ticket__body">{children}</div> : null}
    </section>
  );
}

// The one thing a person types to join: a nickname, on the invitation's ticket.

import { useState } from 'react';
import { MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import type { InvitationPreview } from '../../shared/servers';
import { useServices } from '../app/services';
import { TextField, useAutoFocus } from '../app/TextField';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Ticket } from './Ticket';
import { type JoinEvents, type Outcome, useJoin } from './useJoin';

export interface JoinFormProps {
  readonly link: string;
  readonly preview: InvitationPreview;
  readonly on: JoinEvents;
}

/** The nickname starts as the default from My Profile, so joining can be one click. */
export function JoinForm({ link, preview, on }: JoinFormProps) {
  const { t } = useI18n();
  const { settings } = useServices();
  const [nickname, setNickname] = useState(() => settings.get().profile.nickname);
  const input = useAutoFocus();
  const { fieldError, outcome, submit } = useJoin(link, on, input);
  const joining = outcome.kind === 'joining';
  return (
    <Ticket face={preview}>
      <form className="join-form" onSubmit={(event) => submit(event, nickname)} noValidate>
        <TextField
          text={{ label: t('join.nicknameLabel'), hint: t('join.nicknameHint'), error: fieldError }}
          input={{
            id: 'nickname',
            ref: input,
            className: 'text-input text-input--large',
            value: nickname,
            onChange: (event) => setNickname(event.target.value),
            maxLength: MAX_NICKNAME_LENGTH * 4,
            autoComplete: 'nickname',
            spellCheck: false,
            disabled: joining,
          }}
        />
        <JoinButton joining={joining} />
        <OutcomeNote outcome={outcome} />
      </form>
    </Ticket>
  );
}

function JoinButton({ joining }: { joining: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <button type="submit" className="button button--primary button--wide" disabled={joining}>
        {joining ? t('join.joining') : t('join.submit')}
      </button>
      <p className="fine-print">{t('join.noAccount')}</p>
    </>
  );
}

function OutcomeNote({ outcome }: { outcome: Outcome }) {
  const { t } = useI18n();
  if (outcome.kind === 'cancelled') {
    return (
      <p className="note" role="status">
        {t('join.cancelled')}
      </p>
    );
  }
  if (outcome.kind === 'failed') {
    return (
      <p className="note note--error" role="alert">
        {failureMessage(t, outcome.failure)}
      </p>
    );
  }
  return null;
}

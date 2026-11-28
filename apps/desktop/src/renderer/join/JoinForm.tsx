// What a person gives to join: a nickname and a picture for this server, each optional
// when there is a default to use instead (ADR 0016), on the invitation's ticket. A
// default that was lost, and not kept since, is not offered: it is paused.

import { type ChangeEvent, useState } from 'react';
import { MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import type { InvitationPreview } from '../../shared/servers';
import { isConfirmed } from '../../shared/settings';
import { useServices } from '../app/services';
import { TextField, useAutoFocus } from '../app/TextField';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { usableNickname } from '../profile/custom';
import { useSettings } from '../store/hooks';
import { JoinPicture } from './JoinPicture';
import { Ticket } from './Ticket';
import { type JoinEvents, type Outcome, useJoin } from './useJoin';

export interface JoinFormProps {
  readonly link: string;
  readonly preview: InvitationPreview;
  readonly on: JoinEvents;
}

/** Left as it is, the form joins with the default profile: joining can be one click. */
export function JoinForm({ link, preview, on }: JoinFormProps) {
  const [nickname, setNickname] = useState('');
  const [picture, setPicture] = useState<Uint8Array>();
  const [makeDefault, setMakeDefault] = useState(false);
  const input = useAutoFocus();
  const { fieldError, outcome, submit } = useJoin(link, on, input);
  const joining = outcome.kind === 'joining';
  const form = { nickname, picture, makeDefault };
  return (
    <Ticket face={preview}>
      <form className="join-form" onSubmit={(event) => submit(event, form)} noValidate>
        <NicknameField
          field={{ value: nickname, error: fieldError, disabled: joining, input }}
          onChange={(event) => setNickname(event.target.value)}
        />
        <MakeDefault checked={makeDefault} onChange={setMakeDefault} disabled={joining} />
        <JoinPicture
          choice={{ picture, onChange: setPicture }}
          nickname={nickname}
          disabled={joining}
        />
        <JoinButton joining={joining} />
        <OutcomeNote outcome={outcome} />
      </form>
    </Ticket>
  );
}

interface NicknameFieldProps {
  readonly field: {
    readonly value: string;
    readonly error: string | undefined;
    readonly disabled: boolean;
    readonly input: ReturnType<typeof useAutoFocus>;
  };
  onChange(event: ChangeEvent<HTMLInputElement>): void;
}

/** The nickname for this server; empty uses the default, shown as the placeholder. */
function NicknameField({ field, onChange }: NicknameFieldProps) {
  const { t } = useI18n();
  const { profile } = useSettings(useServices().settings);
  const fallback = usableNickname(profile);
  const hint = fallback
    ? t('join.nicknameDefaultHint', { nickname: fallback })
    : t(isConfirmed(profile, 'nickname') ? 'join.nicknameHint' : 'join.nicknamePausedHint');
  return (
    <TextField
      text={{ label: t('join.nicknameLabel'), hint, error: field.error }}
      input={{
        id: 'nickname',
        ref: field.input,
        className: 'text-input text-input--large',
        value: field.value,
        placeholder: fallback,
        onChange,
        maxLength: MAX_NICKNAME_LENGTH * 4,
        autoComplete: 'nickname',
        spellCheck: false,
        disabled: field.disabled,
      }}
    />
  );
}

interface MakeDefaultProps {
  readonly checked: boolean;
  readonly disabled: boolean;
  onChange(checked: boolean): void;
}

/** Without a default nickname, the one typed here can become it. */
function MakeDefault({ checked, disabled, onChange }: MakeDefaultProps) {
  const { t } = useI18n();
  const fallback = usableNickname(useSettings(useServices().settings).profile);
  if (fallback) {
    return null;
  }
  return (
    <label className="join-form__check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      {t('join.makeDefault')}
    </label>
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

// What a person gives to join: a nickname and a picture for this server, each optional
// when there is a default to use instead (ADR 0016), on the invitation's ticket; and, for
// a server reached by its address, the server password or a request (WayIn). A
// default that was lost, and not kept since, is not offered: it is paused.

import { type ChangeEvent, type FormEvent, useRef, useState } from 'react';
import { MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import { isConfirmed } from '../../shared/settings';
import { useServices } from '../app/services';
import { TextField, useAutoFocus } from '../app/TextField';
import { useI18n } from '../i18n/context';
import { usableNickname } from '../profile/custom';
import { useSettings } from '../store/hooks';
import { Button } from '../ui/buttons';
import { ErrorNote } from '../ui/fields';
import { JoinPicture } from './JoinPicture';
import { type JoinWay, joinFailureMessage } from './join-failure';
import { Ticket, type TicketFace } from './Ticket';
import { type JoinEvents, type Outcome, useJoin } from './useJoin';
import { WayIn } from './WayIn';

export interface JoinFormProps {
  readonly way: JoinWay;
  /** The server, as the ticket shows it. */
  readonly face: TicketFace;
  readonly on: JoinEvents;
}

/** Left as it is, the form joins with the default profile: joining can be one click. */
export function JoinForm({ way, face, on }: JoinFormProps) {
  const { t } = useI18n();
  const form = useJoinForm(way, on);
  const { values, set, joining } = form;
  const eyebrow = way.kind === 'address' ? t('joinAddress.eyebrow') : undefined;
  return (
    <Ticket face={face} eyebrow={eyebrow}>
      <form className="join-form" onSubmit={form.submit} noValidate>
        <NicknameField
          field={{
            value: values.nickname,
            error: form.fieldError,
            disabled: joining,
            input: form.fields.nickname,
          }}
          onChange={(event) => set.nickname(event.target.value)}
        />
        <MakeDefault checked={values.makeDefault} onChange={set.makeDefault} disabled={joining} />
        <JoinPicture
          choice={{ picture: values.picture, onChange: set.picture }}
          nickname={values.nickname}
          disabled={joining}
        />
        <WayIn
          way={way}
          field={{
            value: values.password,
            error: form.passwordError,
            disabled: joining,
            input: form.fields.password,
          }}
          change={set.password}
        />
        <JoinButton joining={joining} password={way.kind === 'address' && way.password} />
        <OutcomeNote outcome={form.outcome} way={way} />
      </form>
    </Ticket>
  );
}

/** What the form holds, and joining with it; the password is cleared once sent. */
function useJoinForm(way: JoinWay, on: JoinEvents) {
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [picture, setPicture] = useState<Uint8Array>();
  const [makeDefault, setMakeDefault] = useState(false);
  const fields = { nickname: useAutoFocus(), password: useRef<HTMLInputElement>(null) };
  const join = useJoin(way, on, fields);
  const values = { nickname, picture, makeDefault, password };
  const set = {
    nickname: setNickname,
    password: setPassword,
    picture: setPicture,
    makeDefault: setMakeDefault,
  };
  const submit = (event: FormEvent) => join.submit(event, values, () => setPassword(''));
  return { ...join, values, set, fields, submit, joining: join.outcome.kind === 'joining' };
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

/** Join, and, unless the server asks for its password, that no account is needed. */
function JoinButton({ joining, password }: { joining: boolean; password: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <Button type="submit" variant="primary" className="button--wide" disabled={joining}>
        {joining ? t('join.joining') : t('join.submit')}
      </Button>
      {password ? null : <p className="fine-print">{t('join.noAccount')}</p>}
    </>
  );
}

function OutcomeNote({ outcome, way }: { outcome: Outcome; way: JoinWay }) {
  const { t } = useI18n();
  if (outcome.kind === 'cancelled') {
    return (
      <p className="note" role="status">
        {t('join.cancelled')}
      </p>
    );
  }
  if (outcome.kind === 'failed') {
    return <ErrorNote>{joinFailureMessage(t, outcome.failure, way)}</ErrorNote>;
  }
  return null;
}
